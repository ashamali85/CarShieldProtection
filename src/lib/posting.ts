import "server-only";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { schema } from "@/db";
import type { Db } from "@/db";
import type { GlAccount, PaymentMethod } from "@/db/schema";
import { dayAfter, lockedThrough, postEntry, reverseEntry, systemAccount, type LineInput } from "@/lib/ledger";
import { daysInMonth } from "@/lib/hr";

/**
 * Keeps the ledger in step with the everyday records. Each invoice, customer payment, expense,
 * money in/out entry, transfer and opening balance has at most one live journal entry. When a
 * record is saved, changed or deleted, `syncLedger` works out what its entry should be now and,
 * if that differs from what is posted, reverses the old entry and posts the new one.
 *
 * The rules here are the same ones scripts/sql/post-history-to-ledger.sql used for past records.
 */

/** Kuwait is UTC+3 all year: the Kuwait calendar date of an instant. */
const kuwaitDate = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);

export type SourceType =
  | "invoice"
  | "payment"
  | "expense"
  | "cash"
  | "transfer"
  | "opening"
  | "bill"
  | "bill_payment"
  | "stock"
  | "accrual"
  | "amortization"
  | "depreciation"
  | "payroll"
  | "payroll_payment"
  | "eos"
  | "disposal"
  | "closing"
  | "allocation";

/** Record kinds that syncLedger can rebuild from the record itself. */
export type SyncType = Exclude<SourceType, "opening" | "closing" | "allocation">;

/** The last day of a "YYYY-MM" month. */
export const monthEnd = (key: string) => `${key}-${String(daysInMonth(+key.slice(0, 4), +key.slice(5, 7))).padStart(2, "0")}`;

/** Asset accounts 1500–1589 hold fixed assets that lose value over time (equipment, fit-out, …). */
export const isFixedAssetAccount = (a: { type: string; code: string }) => a.type === "asset" && a.code >= "1500" && a.code <= "1589";
export type Desired = { date: string; memo: string | null; lines: LineInput[] };

const dr = (accountId: string, amount: number): LineInput => ({ accountId, debit: amount });
const cr = (accountId: string, amount: number): LineInput => ({ accountId, credit: amount });

/** What a record's journal entry should be right now, or null when it should have none. */
async function desiredEntry(db: Db, type: SourceType, id: string): Promise<Desired | null> {
  if (type === "invoice") {
    const [i] = await db.select().from(schema.invoices).where(eq(schema.invoices.id, id)).limit(1);
    if (!i || i.status === "void" || i.subtotalFils <= 0) return null;
    const lines: LineInput[] = [];
    if (i.totalFils > 0) lines.push(dr((await systemAccount(db, "receivable")).id, i.totalFils));
    if (i.discountFils > 0) lines.push(dr((await systemAccount(db, "discounts")).id, i.discountFils));
    lines.push(cr((await systemAccount(db, "sales")).id, i.subtotalFils));
    return { date: kuwaitDate(i.issuedAt), memo: `Invoice ${i.code}`, lines };
  }
  if (type === "payment") {
    const [row] = await db
      .select({ p: schema.payments, code: schema.invoices.code, status: schema.invoices.status })
      .from(schema.payments)
      .innerJoin(schema.invoices, eq(schema.invoices.id, schema.payments.invoiceId))
      .where(eq(schema.payments.id, id))
      .limit(1);
    if (!row || row.status === "void" || !row.p.accountId || row.p.amountFils <= 0) return null;
    return { date: kuwaitDate(row.p.paidAt), memo: `Payment for ${row.code}`, lines: [dr(row.p.accountId, row.p.amountFils), cr((await systemAccount(db, "receivable")).id, row.p.amountFils)] };
  }
  if (type === "expense") {
    const [row] = await db
      .select({ e: schema.expenses, categoryAccountId: schema.expenseCategories.accountId })
      .from(schema.expenses)
      .innerJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.expenses.categoryId))
      .where(eq(schema.expenses.id, id))
      .limit(1);
    if (!row || !row.e.accountId || !row.categoryAccountId || row.categoryAccountId === row.e.accountId || row.e.amountFils <= 0) return null;
    let debit = row.categoryAccountId;
    if (row.e.contractId) {
      // A payment against a recurring cost settles what the monthly charges have built up.
      debit = (await systemAccount(db, "accrued_expenses")).id;
    } else if (row.e.periodFrom && row.e.periodTo) {
      // Paid in advance for a period: held as prepaid and charged month by month (see schedules).
      const [cat] = await db.select({ type: schema.glAccounts.type }).from(schema.glAccounts).where(eq(schema.glAccounts.id, row.categoryAccountId)).limit(1);
      if (cat?.type === "expense") debit = (await systemAccount(db, "prepaid")).id;
    }
    return { date: row.e.date, memo: row.e.description, lines: [dr(debit, row.e.amountFils), cr(row.e.accountId, row.e.amountFils)] };
  }
  if (type === "cash") {
    const [c] = await db.select().from(schema.cashEntries).where(eq(schema.cashEntries.id, id)).limit(1);
    if (!c || !c.accountId || c.amountFils <= 0) return null;
    const memo = c.description || c.kind;
    if (c.kind === "capital_in" || c.kind === "owner_drawing") {
      const shares = await db
        .select({ amount: schema.cashEntryShares.amountFils, capital: schema.partners.capitalAccountId, current: schema.partners.currentAccountId })
        .from(schema.cashEntryShares)
        .innerJoin(schema.partners, eq(schema.partners.id, schema.cashEntryShares.partnerId))
        .where(eq(schema.cashEntryShares.cashEntryId, id))
        .orderBy(asc(schema.partners.createdAt), asc(schema.partners.id));
      // Without a partner for the whole amount the entry cannot be posted yet.
      if (shares.reduce((n, s) => n + s.amount, 0) !== c.amountFils) return null;
      return c.kind === "capital_in"
        ? { date: c.date, memo, lines: [dr(c.accountId, c.amountFils), ...shares.map((s) => cr(s.capital, s.amount))] }
        : { date: c.date, memo, lines: [...shares.map((s) => dr(s.current, s.amount)), cr(c.accountId, c.amountFils)] };
    }
    const other = await systemAccount(db, c.kind === "loan_received" || c.kind === "loan_repayment" ? "loans" : c.kind === "other_income" ? "other_income" : "deposits");
    const moneyIn = c.kind === "loan_received" || c.kind === "other_income" || c.kind === "deposit_refund";
    return { date: c.date, memo, lines: moneyIn ? [dr(c.accountId, c.amountFils), cr(other.id, c.amountFils)] : [dr(other.id, c.amountFils), cr(c.accountId, c.amountFils)] };
  }
  if (type === "transfer") {
    const [x] = await db.select().from(schema.transfers).where(eq(schema.transfers.id, id)).limit(1);
    if (!x || x.amountFils <= 0 || x.fromAccountId === x.toAccountId) return null;
    return { date: x.date, memo: x.description || "Transfer between accounts", lines: [dr(x.toAccountId, x.amountFils), cr(x.fromAccountId, x.amountFils)] };
  }
  if (type === "bill") {
    const [row] = await db
      .select({ b: schema.bills, categoryAccountId: schema.expenseCategories.accountId })
      .from(schema.bills)
      .leftJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.bills.categoryId))
      .where(eq(schema.bills.id, id))
      .limit(1);
    const debit = row?.b.accountId ?? row?.categoryAccountId;
    if (!row || !debit || row.b.amountFils <= 0) return null;
    return { date: row.b.date, memo: `${row.b.code}: ${row.b.description}`, lines: [dr(debit, row.b.amountFils), cr((await systemAccount(db, "payable")).id, row.b.amountFils)] };
  }
  if (type === "bill_payment") {
    const [row] = await db
      .select({ p: schema.billPayments, code: schema.bills.code })
      .from(schema.billPayments)
      .innerJoin(schema.bills, eq(schema.bills.id, schema.billPayments.billId))
      .where(eq(schema.billPayments.id, id))
      .limit(1);
    if (!row || row.p.amountFils <= 0) return null;
    return { date: row.p.date, memo: `Payment of ${row.code}`, lines: [dr((await systemAccount(db, "payable")).id, row.p.amountFils), cr(row.p.accountId, row.p.amountFils)] };
  }
  if (type === "stock") {
    const [row] = await db
      .select({ m: schema.inventoryMovements, item: schema.inventoryItems.nameEn })
      .from(schema.inventoryMovements)
      .innerJoin(schema.inventoryItems, eq(schema.inventoryItems.id, schema.inventoryMovements.itemId))
      .where(eq(schema.inventoryMovements.id, id))
      .limit(1);
    if (!row) return null;
    const m = row.m;
    const date = kuwaitDate(m.createdAt);
    const inventory = (await systemAccount(db, "inventory")).id;
    if (m.reason === "restock") {
      // Bought and paid on the spot. Stock bought on a bill is posted by the bill; stock whose
      // purchase was already recorded as an expense is not posted again.
      // Stock paid through a recorded expense is posted by that expense.
      if (m.expenseId || !m.accountId || !m.totalCostFils || m.totalCostFils <= 0) return null;
      return { date, memo: `Stock bought: ${row.item}`, lines: [dr(inventory, m.totalCostFils), cr(m.accountId, m.totalCostFils)] };
    }
    if (m.unitCostFils == null) return null;
    const value = Math.round((Math.abs(m.deltaMilli) * m.unitCostFils) / 1000);
    if (value <= 0) return null;
    // Used on a job (or put back), or a count correction: at the cost the stock was carried at.
    const other = (await systemAccount(db, m.reason === "adjustment" ? "stock_loss" : "cogs")).id;
    const memo = m.reason === "adjustment" ? `Stock correction: ${row.item}` : `Materials used: ${row.item}`;
    return { date, memo, lines: m.deltaMilli < 0 ? [dr(other, value), cr(inventory, value)] : [dr(inventory, value), cr(other, value)] };
  }
  if (type === "accrual" || type === "amortization" || type === "depreciation") {
    const [s] = await db.select().from(schema.ledgerSchedules).where(and(eq(schema.ledgerSchedules.id, id), eq(schema.ledgerSchedules.kind, type))).limit(1);
    if (!s || s.amountFils <= 0) return null;
    const date = monthEnd(s.month);
    if (type === "depreciation") {
      const [asset] = await db.select({ name: schema.fixedAssets.name }).from(schema.fixedAssets).where(eq(schema.fixedAssets.id, s.refId)).limit(1);
      if (!asset) return null;
      return { date, memo: `Depreciation ${s.month}: ${asset.name}`, lines: [dr((await systemAccount(db, "depreciation")).id, s.amountFils), cr((await systemAccount(db, "accumulated_depreciation")).id, s.amountFils)] };
    }
    if (type === "accrual") {
      const [c] = await db
        .select({ name: schema.recurringCosts.name, accountId: schema.expenseCategories.accountId })
        .from(schema.recurringCosts)
        .innerJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.recurringCosts.categoryId))
        .where(eq(schema.recurringCosts.id, s.refId))
        .limit(1);
      if (!c?.accountId) return null;
      return { date, memo: `${c.name} ${s.month}`, lines: [dr(c.accountId, s.amountFils), cr((await systemAccount(db, "accrued_expenses")).id, s.amountFils)] };
    }
    const [e] = await db
      .select({ description: schema.expenses.description, accountId: schema.expenseCategories.accountId })
      .from(schema.expenses)
      .innerJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.expenses.categoryId))
      .where(eq(schema.expenses.id, s.refId))
      .limit(1);
    if (!e?.accountId) return null;
    return { date, memo: `${e.description} ${s.month}`, lines: [dr(e.accountId, s.amountFils), cr((await systemAccount(db, "prepaid")).id, s.amountFils)] };
  }
  if (type === "payroll" || type === "payroll_payment" || type === "eos") {
    const [run] = await db.select().from(schema.payrollRuns).where(eq(schema.payrollRuns.id, id)).limit(1);
    if (!run || run.status === "draft") return null;
    const key = `${run.year}-${String(run.month).padStart(2, "0")}`;
    if (type === "eos") {
      if (run.eosLiabilityFils == null) return null;
      // The month's charge is the rise in what would be owed to staff since the previous approved month.
      const earlier = await db
        .select({ year: schema.payrollRuns.year, month: schema.payrollRuns.month, eos: schema.payrollRuns.eosLiabilityFils, status: schema.payrollRuns.status })
        .from(schema.payrollRuns);
      const prev = earlier
        .filter((r) => r.status !== "draft" && r.eos != null && (r.year < run.year || (r.year === run.year && r.month < run.month)))
        .sort((a, b) => b.year - a.year || b.month - a.month)[0];
      const change = run.eosLiabilityFils - (prev?.eos ?? 0);
      if (change === 0) return null;
      const expense = (await systemAccount(db, "eos_expense")).id;
      const provision = (await systemAccount(db, "eos_provision")).id;
      return { date: monthEnd(key), memo: `End-of-service provision ${key}`, lines: change > 0 ? [dr(expense, change), cr(provision, change)] : [dr(provision, -change), cr(expense, -change)] };
    }
    const [sum] = await db
      .select({
        net: sql<string>`coalesce(sum(${schema.payslips.netFils}), 0)`,
        employee: sql<string>`coalesce(sum(${schema.payslips.pifssEmployeeFils}), 0)`,
        employer: sql<string>`coalesce(sum(${schema.payslips.pifssEmployerFils}), 0)`,
      })
      .from(schema.payslips)
      .where(eq(schema.payslips.runId, id));
    const net = Number(sum.net);
    const employee = Number(sum.employee);
    const employer = Number(sum.employer);
    const accrued = (await systemAccount(db, "accrued_salaries")).id;
    if (type === "payroll") {
      // What staff earned for the month: owed to them (net pay) and to PIFSS (both shares).
      const lines: LineInput[] = [];
      if (net + employee > 0) lines.push(dr((await systemAccount(db, "salaries")).id, net + employee));
      if (employer > 0) lines.push(dr((await systemAccount(db, "pifss_expense")).id, employer));
      if (net > 0) lines.push(cr(accrued, net));
      if (employee + employer > 0) lines.push(cr((await systemAccount(db, "pifss_payable")).id, employee + employer));
      return lines.length >= 2 ? { date: monthEnd(key), memo: `Payroll ${key}`, lines } : null;
    }
    if (run.status !== "paid" || !run.paidAt || net <= 0) return null;
    // Runs paid before an account could be chosen left by the usual account for bank transfers.
    const paidFrom = run.paidAccountId ?? (await resolveMoneyAccount(db, "", "transfer"));
    if (!paidFrom) return null;
    return { date: kuwaitDate(run.paidAt), memo: `Salaries paid ${key}`, lines: [dr(accrued, net), cr(paidFrom, net)] };
  }
  if (type === "disposal") {
    const [a] = await db.select().from(schema.fixedAssets).where(eq(schema.fixedAssets.id, id)).limit(1);
    if (!a || !a.disposedOn || a.costFils <= 0) return null;
    // Sold or scrapped: the asset leaves the books; what it had not yet lost in value is written off.
    const rows = await db.select({ amount: schema.ledgerSchedules.amountFils }).from(schema.ledgerSchedules).where(and(eq(schema.ledgerSchedules.kind, "depreciation"), eq(schema.ledgerSchedules.refId, id)));
    const written = Math.min(rows.reduce((n, r) => n + r.amount, 0), a.costFils);
    const lines: LineInput[] = [];
    if (written > 0) lines.push(dr((await systemAccount(db, "accumulated_depreciation")).id, written));
    if (a.costFils - written > 0) lines.push(dr((await systemAccount(db, "depreciation")).id, a.costFils - written));
    lines.push(cr(await assetAccountId(db, a), a.costFils));
    return { date: a.disposedOn, memo: `Asset disposed: ${a.name}`, lines };
  }
  // Opening balances, year-end closings and profit shares have no record to rebuild from: they are posted directly.
  return null;
}

/** The fixed-asset account an asset's cost sits in: where its purchase was posted, else Equipment & tools. */
export async function assetAccountId(db: Db, a: { expenseId: string | null; billId: string | null }): Promise<string> {
  if (a.expenseId) {
    const [r] = await db.select({ id: schema.expenseCategories.accountId }).from(schema.expenses).innerJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.expenses.categoryId)).where(eq(schema.expenses.id, a.expenseId)).limit(1);
    if (r?.id) return r.id;
  }
  if (a.billId) {
    const [r] = await db.select({ direct: schema.bills.accountId, via: schema.expenseCategories.accountId }).from(schema.bills).leftJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.bills.categoryId)).where(eq(schema.bills.id, a.billId)).limit(1);
    if (r?.direct ?? r?.via) return (r.direct ?? r.via)!;
  }
  return (await systemAccount(db, "fixed_assets")).id;
}

const lineKey = (l: { accountId: string; debit: number; credit: number }) => `${l.accountId}:${l.debit}:${l.credit}`;
const sameLines = (a: { accountId: string; debit: number; credit: number }[], b: { accountId: string; debit: number; credit: number }[]) =>
  a.length === b.length && a.map(lineKey).sort().join("|") === b.map(lineKey).sort().join("|");

/** The entries of a record that are still in force (not reversals, and not reversed). */
export async function liveEntries(db: Db, type: SourceType, id: string) {
  const entries = await db
    .select()
    .from(schema.journalEntries)
    .where(and(eq(schema.journalEntries.sourceType, type), eq(schema.journalEntries.sourceId, id)))
    .orderBy(asc(schema.journalEntries.createdAt));
  const reversed = new Set(entries.map((e) => e.reversesId).filter(Boolean));
  return entries.filter((e) => !e.reversesId && !reversed.has(e.id));
}

/** Makes the ledger match `desired` for one record. Returns true when something was posted or reversed. */
export async function applyDesired(db: Db, type: SourceType, id: string, desired: Desired | null, userId?: string | null): Promise<boolean> {
  const live = await liveEntries(db, type, id);
  // Closed periods stay as they were reported: a correction to a record dated inside one is posted
  // on the first open day instead.
  const lock = await lockedThrough(db);
  const open = (d: string) => (lock && d <= lock ? dayAfter(lock) : d);
  if (desired && live.length === 1 && (live[0].date === desired.date || (lock != null && desired.date <= lock && live[0].date > lock))) {
    const lines = await db.select().from(schema.journalLines).where(eq(schema.journalLines.entryId, live[0].id));
    if (
      sameLines(
        lines.map((l) => ({ accountId: l.accountId, debit: l.debitFils, credit: l.creditFils })),
        desired.lines.map((l) => ({ accountId: l.accountId, debit: l.debit ?? 0, credit: l.credit ?? 0 })),
      )
    )
      return false;
  }
  if (!desired && live.length === 0) return false;
  // A reversal carries the date of the entry it cancels, so reports for that date net to zero.
  for (const e of live) await reverseEntry(db, e.id, { date: open(e.date), memo: `Reversal of ${e.code}`, userId });
  if (desired) await postEntry(db, { ...desired, date: open(desired.date), sourceType: type, sourceId: id, userId });
  return true;
}

/** Call after saving, changing or deleting an invoice, payment, expense, money entry or transfer. */
export async function syncLedger(db: Db, type: SyncType, id: string, userId?: string | null): Promise<boolean> {
  return applyDesired(db, type, id, await desiredEntry(db, type, id), userId);
}

/**
 * Sets what an account held on the day the books start (zero removes it). Assets get a positive
 * figure for money held; liabilities and equity a positive figure for money owed.
 */
export async function setOpeningBalance(db: Db, account: GlAccount, amountFils: number, date: string, userId?: string | null): Promise<boolean> {
  const equity = await systemAccount(db, "opening_balances");
  const debitNormal = account.type === "asset" || account.type === "expense";
  const asDebit = debitNormal ? amountFils > 0 : amountFils < 0;
  const amount = Math.abs(amountFils);
  const desired: Desired | null =
    amount === 0 || account.id === equity.id
      ? null
      : { date, memo: `Opening balance: ${account.nameEn}`, lines: asDebit ? [dr(account.id, amount), cr(equity.id, amount)] : [dr(equity.id, amount), cr(account.id, amount)] };
  return applyDesired(db, "opening", account.id, desired, userId);
}

/** The opening balance currently posted for an account (signed the way setOpeningBalance takes it) and its date. */
export async function openingBalanceOf(db: Db, account: GlAccount): Promise<{ amountFils: number; date: string } | null> {
  const [live] = await liveEntries(db, "opening", account.id);
  if (!live) return null;
  const lines = await db.select().from(schema.journalLines).where(and(eq(schema.journalLines.entryId, live.id), eq(schema.journalLines.accountId, account.id)));
  const balance = lines.reduce((n, l) => n + l.debitFils - l.creditFils, 0);
  const debitNormal = account.type === "asset" || account.type === "expense";
  return { amountFils: debitNormal ? balance : -balance, date: live.date };
}

/**
 * Goes through every record and repairs any whose entry is missing or out of date (and reverses
 * entries whose record no longer exists). Returns how many records were corrected.
 */
export async function syncAll(db: Db, userId?: string | null): Promise<{ checked: number; corrected: number }> {
  const tables = {
    cash: schema.cashEntries,
    invoice: schema.invoices,
    payment: schema.payments,
    expense: schema.expenses,
    transfer: schema.transfers,
    bill: schema.bills,
    bill_payment: schema.billPayments,
    stock: schema.inventoryMovements,
    accrual: schema.ledgerSchedules,
    amortization: schema.ledgerSchedules,
    depreciation: schema.ledgerSchedules,
    payroll: schema.payrollRuns,
    payroll_payment: schema.payrollRuns,
    eos: schema.payrollRuns,
    disposal: schema.fixedAssets,
  } as const;
  let checked = 0;
  let corrected = 0;
  for (const type of Object.keys(tables) as SyncType[]) {
    const table = tables[type];
    const existing = new Set((await db.select({ id: table.id }).from(table)).map((r) => r.id));
    // Records that were deleted but still have entries.
    const posted = await db.selectDistinct({ id: schema.journalEntries.sourceId }).from(schema.journalEntries).where(and(eq(schema.journalEntries.sourceType, type), isNotNull(schema.journalEntries.sourceId)));
    for (const id of new Set([...existing, ...posted.map((p) => p.id!)])) {
      checked++;
      if (await syncLedger(db, type, id, userId)) corrected++;
    }
  }
  return { checked, corrected };
}

/** Accounts that hold money, in code order. */
export async function moneyAccounts(db: Db, opts: { activeOnly?: boolean } = {}): Promise<GlAccount[]> {
  const rows = await db.select().from(schema.glAccounts).where(isNotNull(schema.glAccounts.moneyKind)).orderBy(asc(schema.glAccounts.code));
  return opts.activeOnly ? rows.filter((a) => a.active) : rows;
}

/** The money account a form asked for when it is a valid one, otherwise the usual account for the payment method. */
export async function resolveMoneyAccount(db: Db, requestedId: string, method: PaymentMethod): Promise<string | null> {
  if (requestedId) {
    const [a] = await db
      .select({ id: schema.glAccounts.id })
      .from(schema.glAccounts)
      .where(and(eq(schema.glAccounts.id, requestedId), isNotNull(schema.glAccounts.moneyKind), eq(schema.glAccounts.active, true)))
      .limit(1);
    if (a) return a.id;
  }
  const [m] = await db.select({ id: schema.paymentMethodAccounts.accountId }).from(schema.paymentMethodAccounts).where(eq(schema.paymentMethodAccounts.method, method)).limit(1);
  return m?.id ?? null;
}

/** Re-posts every expense of the given categories (after a category is pointed at another account). */
export async function resyncCategories(db: Db, categoryIds: string[], userId?: string | null): Promise<void> {
  if (categoryIds.length === 0) return;
  const rows = await db.select({ id: schema.expenses.id }).from(schema.expenses).where(inArray(schema.expenses.categoryId, categoryIds));
  for (const r of rows) await syncLedger(db, "expense", r.id, userId);
}

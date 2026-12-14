import "server-only";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { schema } from "@/db";
import type { Db } from "@/db";
import type { GlAccount, PaymentMethod } from "@/db/schema";
import { postEntry, reverseEntry, systemAccount, type LineInput } from "@/lib/ledger";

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

export type SourceType = "invoice" | "payment" | "expense" | "cash" | "transfer" | "opening";
type Desired = { date: string; memo: string | null; lines: LineInput[] };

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
    return { date: row.e.date, memo: row.e.description, lines: [dr(row.categoryAccountId, row.e.amountFils), cr(row.e.accountId, row.e.amountFils)] };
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
  // Opening balances have no record of their own: they are set through setOpeningBalance.
  return null;
}

const lineKey = (l: { accountId: string; debit: number; credit: number }) => `${l.accountId}:${l.debit}:${l.credit}`;
const sameLines = (a: { accountId: string; debit: number; credit: number }[], b: { accountId: string; debit: number; credit: number }[]) =>
  a.length === b.length && a.map(lineKey).sort().join("|") === b.map(lineKey).sort().join("|");

/** The entries of a record that are still in force (not reversals, and not reversed). */
async function liveEntries(db: Db, type: SourceType, id: string) {
  const entries = await db
    .select()
    .from(schema.journalEntries)
    .where(and(eq(schema.journalEntries.sourceType, type), eq(schema.journalEntries.sourceId, id)))
    .orderBy(asc(schema.journalEntries.createdAt));
  const reversed = new Set(entries.map((e) => e.reversesId).filter(Boolean));
  return entries.filter((e) => !e.reversesId && !reversed.has(e.id));
}

/** Makes the ledger match `desired` for one record. Returns true when something was posted or reversed. */
async function applyDesired(db: Db, type: SourceType, id: string, desired: Desired | null, userId?: string | null): Promise<boolean> {
  const live = await liveEntries(db, type, id);
  if (desired && live.length === 1 && live[0].date === desired.date) {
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
  for (const e of live) await reverseEntry(db, e.id, { date: e.date, memo: `Reversal of ${e.code}`, userId });
  if (desired) await postEntry(db, { ...desired, sourceType: type, sourceId: id, userId });
  return true;
}

/** Call after saving, changing or deleting an invoice, payment, expense, money entry or transfer. */
export async function syncLedger(db: Db, type: Exclude<SourceType, "opening">, id: string, userId?: string | null): Promise<boolean> {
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
  const ids = async (type: Exclude<SourceType, "opening">) => {
    const table = { invoice: schema.invoices, payment: schema.payments, expense: schema.expenses, cash: schema.cashEntries, transfer: schema.transfers }[type];
    return (await db.select({ id: table.id }).from(table)).map((r) => r.id);
  };
  let checked = 0;
  let corrected = 0;
  for (const type of ["cash", "invoice", "payment", "expense", "transfer"] as const) {
    const existing = new Set(await ids(type));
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

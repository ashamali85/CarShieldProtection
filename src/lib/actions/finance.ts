"use server";

import { PAYMENT_METHODS } from "@/lib/payment-methods";
import { and, asc, count, eq, isNull, ne } from "drizzle-orm";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { getDb, schema } from "@/db";
import type { CashEntryKind, PaymentMethod } from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import type { ActionState } from "@/components/forms";
import { addDaysIso } from "@/lib/hr";
import { kwdToFils, langFrom, optStr, str, t, UUID_RE } from "./helpers";
import { audit, changes } from "@/lib/audit";
import { nextAccountCode, systemAccount } from "@/lib/ledger";
import { resolveMoneyAccount, resyncCategories, syncLedger } from "@/lib/posting";
import { syncSchedules } from "@/lib/schedules";
import { createBill } from "@/lib/bills";
import { todayKuwait } from "@/lib/dates";
import { isClosed } from "@/lib/ledger";

async function contractName(id: string) {
  const db = await getDb();
  const [c] = await db.select({ name: schema.recurringCosts.name }).from(schema.recurringCosts).where(eq(schema.recurringCosts.id, id)).limit(1);
  return c?.name ?? null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date between 2000 and 2100 (rejects 2026-02-31). */
const DATE = {
  test: (v: string) => {
    if (!DATE_RE.test(v) || v < "2000-01-01" || v > "2100-12-31") return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  },
};
const METHODS: readonly PaymentMethod[] = PAYMENT_METHODS;
const KINDS: CashEntryKind[] = ["capital_in", "owner_drawing", "loan_received", "loan_repayment", "other_income", "deposit_paid", "deposit_refund"];
const method = (fd: FormData) => METHODS.find((m) => m === str(fd, "method")) ?? null;
const positive = (fd: FormData, k: string) => {
  const v = kwdToFils(str(fd, k));
  return v && v > 0 ? v : null;
};
/** Only return to finance pages we know. */
const back = (fd: FormData, lang: string, fallback: string) => {
  const b = str(fd, "back");
  return b.startsWith(`/${lang}/finance/`) ? b : fallback;
};

export async function saveExpense(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const id = str(fd, "id");
  const date = str(fd, "date");
  const categoryId = str(fd, "categoryId");
  const description = str(fd, "description");
  const amount = positive(fd, "amount");
  const m = method(fd);
  const X = t(lang).finance.expenses;
  if (!DATE.test(date) || !UUID_RE.test(categoryId) || !description || !amount || !m) return { error: X.invalid };
  const db = await getDb();
  if (await isClosed(db, date)) return { error: t(lang).finance.journal.locked };
  const [cat] = await db.select({ kind: schema.expenseCategories.kind }).from(schema.expenseCategories).where(eq(schema.expenseCategories.id, categoryId)).limit(1);
  if (!cat) return { error: X.invalid };
  const existing0 = UUID_RE.test(id) ? (await db.select({ categoryId: schema.expenses.categoryId }).from(schema.expenses).where(eq(schema.expenses.id, id)).limit(1))[0] : undefined;
  // Stock is bought in Inventory, so its cost follows the stock; only an expense already there may stay.
  if (cat.kind === "inventory" && existing0?.categoryId !== categoryId) return { error: t(lang).finance.stock.useRestock };
  const existing = UUID_RE.test(id) ? (await db.select().from(schema.expenses).where(eq(schema.expenses.id, id)).limit(1))[0] : undefined;
  // Optional period the payment covers. Not used for assets or contract payments.
  let periodFrom: string | null = null;
  let periodTo: string | null = null;
  if (fd.get("hasPeriod") === "on" && cat.kind === "operating" && !existing?.contractId) {
    periodFrom = str(fd, "periodFrom");
    periodTo = str(fd, "periodTo");
    if (!DATE.test(periodFrom) || !DATE.test(periodTo) || periodTo < periodFrom || periodTo > addDaysIso(periodFrom, 5 * 366)) return { error: X.periodInvalid };
  }
  if (!UUID_RE.test(id) && str(fd, "payWhen") === "later") {
    // Bought now, paid later: it becomes a bill owed to the supplier instead of a paid expense.
    const B = t(lang).finance.bills;
    const supplier = str(fd, "vendor");
    const dueDate = str(fd, "dueDate") || date;
    const [cat] = await db.select({ accountId: schema.expenseCategories.accountId }).from(schema.expenseCategories).where(eq(schema.expenseCategories.id, categoryId)).limit(1);
    if (!supplier || !cat?.accountId || !DATE.test(dueDate)) return { error: B.invalid };
    if (dueDate < date) return { error: B.dueBeforeDate };
    const bill = await createBill(db, { supplier, date, dueDate, description, amountFils: amount, categoryId, reference: optStr(fd, "reference"), userId: user.id });
    await syncSchedules(db, todayKuwait(), user.id);
    await audit("bill.create", { type: "bill", id: bill.id, label: bill.code }, { supplier, amountFils: amount, date, dueDate, description });
    redirect(`/${lang}/finance/bills/${bill.id}`);
  }
  // Paid from the chosen money account, or the usual one for the payment method.
  const accountId = await resolveMoneyAccount(db, str(fd, "accountId"), m);
  const values = { date, categoryId, description, amountFils: amount, method: m, vendor: optStr(fd, "vendor"), reference: optStr(fd, "reference"), periodFrom, periodTo, accountId };
  if (existing) {
    if (existing.contractId) {
      // A contract payment keeps the contract's category.
      const [c] = await db.select({ categoryId: schema.recurringCosts.categoryId }).from(schema.recurringCosts).where(eq(schema.recurringCosts.id, existing.contractId)).limit(1);
      if (c) values.categoryId = c.categoryId;
    }
    await db.update(schema.expenses).set(values).where(eq(schema.expenses.id, id));
    await syncLedger(db, "expense", id, user.id);
    await syncSchedules(db, todayKuwait(), user.id);
    await audit("expense.update", { type: "expense", id, label: description }, changes(existing, values, ["date", "categoryId", "description", "amountFils", "method", "vendor", "reference", "periodFrom", "periodTo", "accountId"]));
    redirect(back(fd, lang, `/${lang}/finance/expenses`));
  }
  const [row] = await db.insert(schema.expenses).values({ ...values, createdById: user.id }).returning({ id: schema.expenses.id });
  await syncLedger(db, "expense", row.id, user.id);
  await syncSchedules(db, todayKuwait(), user.id);
  await audit("expense.create", { type: "expense", id: row.id, label: description }, { amountFils: amount, method: m, date, vendor: values.vendor });
  refresh();
  return undefined;
}

export async function deleteExpense(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const id = str(fd, "id");
  if (!UUID_RE.test(id)) return undefined;
  const db = await getDb();
  const gone = await db.delete(schema.expenses).where(eq(schema.expenses.id, id)).returning();
  // The record is gone, so its ledger entry is reversed.
  if (gone[0]) await syncLedger(db, "expense", id, user.id);
  if (gone[0]) await syncSchedules(db, todayKuwait(), user.id);
  if (gone[0]) await audit("expense.delete", { type: "expense", label: gone[0].description }, { amountFils: gone[0].amountFils, date: gone[0].date });
  refresh();
  return undefined;
}

export async function saveCashEntry(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const date = str(fd, "date");
  const kind = KINDS.find((k) => k === str(fd, "kind"));
  const amount = positive(fd, "amount");
  const m = method(fd);
  if (!DATE.test(date) || !kind || !amount || !m) return { error: t(lang).finance.money.invalid };
  const db = await getDb();
  if (await isClosed(db, date)) return { error: t(lang).finance.journal.locked };
  // Capital and withdrawals belong to a partner (once partners are set up).
  const partnerId = str(fd, "partnerId");
  const ownerKind = kind === "capital_in" || kind === "owner_drawing";
  let partner: { id: string } | undefined;
  if (ownerKind) {
    const partners = await db.select({ id: schema.partners.id }).from(schema.partners).where(eq(schema.partners.active, true));
    partner = partners.find((p) => p.id === partnerId);
    if (partners.length > 0 && !partner) return { error: t(lang).finance.money.partnerRequired };
  }
  const accountId = await resolveMoneyAccount(db, str(fd, "accountId"), m);
  const [entry] = await db
    .insert(schema.cashEntries)
    .values({ date, kind, amountFils: amount, method: m, description: optStr(fd, "description"), createdById: user.id, accountId })
    .returning({ id: schema.cashEntries.id });
  if (partner) await db.insert(schema.cashEntryShares).values({ cashEntryId: entry.id, partnerId: partner.id, amountFils: amount });
  await syncLedger(db, "cash", entry.id, user.id);
  await audit("cash.create", { type: "cash", label: t("en").finance.money.kinds[kind] }, { kind, amountFils: amount, method: m, date, description: optStr(fd, "description") });
  refresh();
  return undefined;
}

export async function deleteCashEntry(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const id = str(fd, "id");
  if (!UUID_RE.test(id)) return undefined;
  const db = await getDb();
  const gone = await db.delete(schema.cashEntries).where(eq(schema.cashEntries.id, id)).returning();
  if (gone[0]) await syncLedger(db, "cash", id, user.id);
  if (gone[0]) await audit("cash.delete", { type: "cash", label: gone[0].description ?? gone[0].kind }, { kind: gone[0].kind, amountFils: gone[0].amountFils, date: gone[0].date });
  refresh();
  return undefined;
}

export async function saveFinanceSettings(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.manage");
  const raw = str(fd, "openingCash").replace(/^-/, "");
  const amount = kwdToFils(raw);
  const negative = str(fd, "openingCash").startsWith("-");
  const date = str(fd, "openingDate");
  if (amount === null || !DATE.test(date)) return { error: t(lang).finance.settings.invalid };
  const db = await getDb();
  const values = { id: 1, openingCashFils: negative ? -amount : amount, openingDate: date };
  const [before] = await db.select().from(schema.financeSettings).limit(1);
  await db.insert(schema.financeSettings).values(values).onConflictDoUpdate({ target: schema.financeSettings.id, set: { ...values, updatedAt: new Date() } });
  await audit("finance.settings", null, { openingCashFils: [before?.openingCashFils ?? null, values.openingCashFils], date: [before?.openingDate ?? null, date] });
  refresh();
  return undefined;
}

export async function saveExpenseCategory(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const S = t(lang).finance.settings;
  const id = str(fd, "id");
  const nameEn = str(fd, "nameEn");
  const nameAr = str(fd, "nameAr");
  const kindRaw = str(fd, "kind");
  const kind = kindRaw === "asset" ? ("asset" as const) : kindRaw === "inventory" ? ("inventory" as const) : ("operating" as const);
  if (!nameEn || !nameAr) return { error: S.invalid };
  const db = await getDb();
  const [clash] = await db
    .select({ id: schema.expenseCategories.id })
    .from(schema.expenseCategories)
    .where(and(eq(schema.expenseCategories.nameEn, nameEn), UUID_RE.test(id) ? ne(schema.expenseCategories.id, id) : undefined))
    .limit(1);
  if (clash) return { error: S.exists };
  if (UUID_RE.test(id) && kind === "asset") {
    // Recurring costs must stay operating expenses.
    const [used] = await db.select({ id: schema.recurringCosts.id }).from(schema.recurringCosts).where(eq(schema.recurringCosts.categoryId, id)).limit(1);
    if (used) return { error: S.usedByContract };
  }
  if (UUID_RE.test(id)) {
    const [before] = await db.select({ accountId: schema.expenseCategories.accountId, nameEn: schema.expenseCategories.nameEn }).from(schema.expenseCategories).where(eq(schema.expenseCategories.id, id)).limit(1);
    if (!before) return { error: S.invalid };
    // The ledger account its expenses post to. Left alone when the form does not send one.
    let accountId = before.accountId;
    const wanted = str(fd, "accountId");
    if (UUID_RE.test(wanted) && wanted !== before.accountId) {
      const [a] = await db.select({ id: schema.glAccounts.id }).from(schema.glAccounts).where(and(eq(schema.glAccounts.id, wanted), eq(schema.glAccounts.active, true))).limit(1);
      if (!a) return { error: S.invalid };
      accountId = a.id;
    }
    // Stock purchases always post to Inventory.
    if (kind === "inventory") accountId = (await systemAccount(db, "inventory")).id;
    await db.update(schema.expenseCategories).set({ nameEn, nameAr, kind, active: fd.get("active") === "on", accountId }).where(eq(schema.expenseCategories.id, id));
    if (accountId !== before.accountId) {
      // Every expense already recorded in this category moves to the new account.
      await resyncCategories(db, [id], user.id);
    } else if (accountId) {
      // An expense account created for this category alone follows the category's new name.
      const [own] = await db
        .select({ id: schema.glAccounts.id })
        .from(schema.glAccounts)
        .where(and(eq(schema.glAccounts.id, accountId), isNull(schema.glAccounts.systemKey), isNull(schema.glAccounts.moneyKind), eq(schema.glAccounts.type, "expense"), eq(schema.glAccounts.nameEn, before.nameEn)));
      if (own) await db.update(schema.glAccounts).set({ nameEn, nameAr }).where(eq(schema.glAccounts.id, own.id));
    }
    await audit("finance.category", { type: "category", id, label: nameEn }, { kind, active: fd.get("active") === "on" });
  } else {
    const code = `${nameEn.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "cat"}_${Date.now().toString(36)}`;
    // A running cost posts to its own expense account; an asset purchase is assigned to an account when it is reclassified.
    let accountId: string | null = null;
    if (kind === "inventory") accountId = (await systemAccount(db, "inventory")).id;
    if (kind === "operating") {
      const accountCode = await nextAccountCode(db, 6100, 6890);
      if (!accountCode) return { error: S.invalid };
      const [account] = await db.insert(schema.glAccounts).values({ code: accountCode, nameEn, nameAr, type: "expense" }).returning({ id: schema.glAccounts.id });
      accountId = account.id;
    }
    await db.insert(schema.expenseCategories).values({ code, nameEn, nameAr, kind, sortOrder: 50, accountId });
    await audit("finance.category", { type: "category", label: nameEn }, { kind });
  }
  refresh();
  return undefined;
}

/* ---------------------------------------------------------------- Recurring costs (contracts) */

const dueDayOf = (fd: FormData) => {
  const n = Number(str(fd, "dueDay"));
  return Number.isInteger(n) && n >= 1 && n <= 28 ? n : null;
};

export async function saveContract(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.manage");
  const C = t(lang).finance.contracts;
  const id = str(fd, "id");
  const isEdit = UUID_RE.test(id);
  const name = str(fd, "name");
  const categoryId = str(fd, "categoryId");
  const startDate = str(fd, "startDate");
  const endDate = optStr(fd, "endDate");
  const dueDay = dueDayOf(fd);
  const monthly = isEdit ? 1 : positive(fd, "monthly");
  if (!name || !UUID_RE.test(categoryId) || !DATE.test(startDate) || (endDate && (!DATE.test(endDate) || endDate < startDate)) || !dueDay || !monthly) return { error: C.invalid };
  const db = await getDb();
  const [cat] = await db.select({ kind: schema.expenseCategories.kind }).from(schema.expenseCategories).where(eq(schema.expenseCategories.id, categoryId)).limit(1);
  if (!cat || cat.kind !== "operating") return { error: C.invalid };
  const values = { name, categoryId, vendor: optStr(fd, "vendor"), startDate, endDate, dueDay, notes: optStr(fd, "notes") };
  if (isEdit) {
    const rates = await db
      .select({ id: schema.recurringCostRates.id, from: schema.recurringCostRates.effectiveFrom })
      .from(schema.recurringCostRates)
      .where(eq(schema.recurringCostRates.contractId, id))
      .orderBy(asc(schema.recurringCostRates.effectiveFrom));
    // The new start can't pass an amount change, and the first amount always starts with the contract.
    if (rates.slice(1).some((r) => r.from <= startDate)) return { error: C.startAfterChange };
    if (endDate && rates.slice(1).some((r) => r.from > endDate)) return { error: C.endBeforeChange };
    const [before] = await db.select().from(schema.recurringCosts).where(eq(schema.recurringCosts.id, id)).limit(1);
    await db.update(schema.recurringCosts).set(values).where(eq(schema.recurringCosts.id, id));
    await audit("contract.update", { type: "contract", id, label: name }, changes(before, values, ["name", "categoryId", "vendor", "startDate", "endDate", "dueDay", "notes"]));
    if (rates[0] && rates[0].from !== startDate) await db.update(schema.recurringCostRates).set({ effectiveFrom: startDate }).where(eq(schema.recurringCostRates.id, rates[0].id));
    // Payments follow the contract's category.
    await db.update(schema.expenses).set({ categoryId }).where(eq(schema.expenses.contractId, id));
    await syncSchedules(db, todayKuwait());
    refresh();
    return undefined;
  }
  const [row] = await db.insert(schema.recurringCosts).values(values).returning({ id: schema.recurringCosts.id });
  await db.insert(schema.recurringCostRates).values({ contractId: row.id, effectiveFrom: startDate, monthlyFils: monthly });
  await syncSchedules(db, todayKuwait());
  await audit("contract.create", { type: "contract", id: row.id, label: name }, { monthlyFils: monthly, startDate, endDate, vendor: values.vendor });
  redirect(`/${lang}/finance/contracts/${row.id}`);
}

export async function deleteContract(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.manage");
  const id = str(fd, "id");
  if (!UUID_RE.test(id)) return undefined;
  const db = await getDb();
  const [{ n }] = await db.select({ n: count() }).from(schema.expenses).where(eq(schema.expenses.contractId, id));
  if (n > 0) return { error: t(lang).finance.contracts.cannotDelete };
  const gone = await db.delete(schema.recurringCosts).where(eq(schema.recurringCosts.id, id)).returning({ name: schema.recurringCosts.name });
  if (gone[0]) await syncSchedules(db, todayKuwait());
  if (gone[0]) await audit("contract.delete", { type: "contract", label: gone[0].name });
  redirect(`/${lang}/finance/contracts`);
}

export async function addContractRate(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.manage");
  const C = t(lang).finance.contracts;
  const contractId = str(fd, "contractId");
  const effectiveFrom = str(fd, "effectiveFrom");
  const monthly = positive(fd, "monthly");
  if (!UUID_RE.test(contractId) || !DATE.test(effectiveFrom) || !monthly) return { error: C.rateInvalid };
  const db = await getDb();
  const [c] = await db.select({ start: schema.recurringCosts.startDate, end: schema.recurringCosts.endDate }).from(schema.recurringCosts).where(eq(schema.recurringCosts.id, contractId)).limit(1);
  if (!c || effectiveFrom <= c.start || (c.end && effectiveFrom > c.end)) return { error: C.rateInvalid };
  const [clash] = await db
    .select({ id: schema.recurringCostRates.id })
    .from(schema.recurringCostRates)
    .where(and(eq(schema.recurringCostRates.contractId, contractId), eq(schema.recurringCostRates.effectiveFrom, effectiveFrom)))
    .limit(1);
  if (clash) return { error: C.rateExists };
  await db.insert(schema.recurringCostRates).values({ contractId, effectiveFrom, monthlyFils: monthly });
  await syncSchedules(db, todayKuwait());
  await audit("contract.rate", { type: "contract", id: contractId, label: await contractName(contractId) }, { monthlyFils: monthly, startDate: effectiveFrom });
  refresh();
  return undefined;
}

export async function deleteContractRate(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.manage");
  const id = str(fd, "id");
  const contractId = str(fd, "contractId");
  if (!UUID_RE.test(id) || !UUID_RE.test(contractId)) return undefined;
  const db = await getDb();
  // The first amount can't be removed: the contract always needs one.
  const rates = await db
    .select({ id: schema.recurringCostRates.id })
    .from(schema.recurringCostRates)
    .where(eq(schema.recurringCostRates.contractId, contractId))
    .orderBy(asc(schema.recurringCostRates.effectiveFrom));
  if (rates.length < 2 || rates[0].id === id) return undefined;
  const gone = await db
    .delete(schema.recurringCostRates)
    .where(and(eq(schema.recurringCostRates.id, id), eq(schema.recurringCostRates.contractId, contractId)))
    .returning();
  if (gone[0]) await syncSchedules(db, todayKuwait());
  if (gone[0]) await audit("contract.deleteRate", { type: "contract", id: contractId, label: await contractName(contractId) }, { monthlyFils: gone[0].monthlyFils, startDate: gone[0].effectiveFrom });
  refresh();
  return undefined;
}

export async function recordContractPayment(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const T = t(lang).finance;
  const contractId = str(fd, "contractId");
  const date = str(fd, "date");
  const amount = positive(fd, "amount");
  const m = method(fd);
  if (!UUID_RE.test(contractId) || !DATE.test(date) || !amount || !m) return { error: T.contracts.paymentInvalid };
  const db = await getDb();
  if (await isClosed(db, date)) return { error: t(lang).finance.journal.locked };
  const [c] = await db.select().from(schema.recurringCosts).where(eq(schema.recurringCosts.id, contractId)).limit(1);
  if (!c) return { error: T.contracts.paymentInvalid };
  const [paid] = await db.insert(schema.expenses).values({
    accountId: await resolveMoneyAccount(db, str(fd, "accountId"), m),
    date,
    categoryId: c.categoryId,
    description: optStr(fd, "description") ?? T.expenses.contractPayment.replace("{name}", c.name),
    amountFils: amount,
    method: m,
    vendor: c.vendor,
    reference: optStr(fd, "reference"),
    contractId,
    createdById: user.id,
  }).returning({ id: schema.expenses.id });
  await syncLedger(db, "expense", paid.id, user.id);
  await audit("contract.payment", { type: "contract", id: contractId, label: c.name }, { amountFils: amount, method: m, date });
  refresh();
  return undefined;
}

/** Turns an ordinary expense (recorded before the contract existed) into a payment against it. */
export async function linkExpenseToContract(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.manage");
  const contractId = str(fd, "contractId");
  const id = str(fd, "id");
  if (!UUID_RE.test(contractId) || !UUID_RE.test(id)) return undefined;
  const db = await getDb();
  const [c] = await db.select({ categoryId: schema.recurringCosts.categoryId }).from(schema.recurringCosts).where(eq(schema.recurringCosts.id, contractId)).limit(1);
  if (!c) return undefined;
  const linked = await db
    .update(schema.expenses)
    .set({ contractId, categoryId: c.categoryId, periodFrom: null, periodTo: null })
    .where(and(eq(schema.expenses.id, id), isNull(schema.expenses.contractId)))
    .returning({ description: schema.expenses.description, amountFils: schema.expenses.amountFils });
  // A linked payment now settles the contract's monthly charges instead of counting as a cost by itself.
  if (linked[0]) await syncLedger(db, "expense", id);
  if (linked[0]) await audit("contract.link", { type: "contract", id: contractId, label: await contractName(contractId) }, { description: linked[0].description, amountFils: linked[0].amountFils });
  refresh();
  return undefined;
}

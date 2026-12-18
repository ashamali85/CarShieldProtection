import "server-only";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { schema } from "@/db";
import type { Db } from "@/db";
import { ensureInventoryCategory } from "@/lib/finance";
import { accrueByMonth, rateSegments, spreadByMonth } from "@/lib/accrual";
import { isFixedAssetAccount, monthEnd, syncAll, syncLedger } from "@/lib/posting";

/**
 * Month-by-month automatic postings:
 *  - accrual:       a recurring cost (rent) charges each month, paid or not;
 *  - amortization:  an expense paid for a period is charged over the months it covers;
 *  - depreciation:  a fixed asset loses its cost evenly over its life.
 * Each month gets one row in ledger_schedules and one journal entry dated the last day of the month.
 * Months are brought in up to and including the current month; months inside a closed period are left alone.
 */

type Want = { kind: "accrual" | "amortization" | "depreciation"; refId: string; month: string; amountFils: number };

/** Straight line: the same amount every month, the last month taking the remainder. */
export function depreciationPlan(costFils: number, lifeMonths: number, acquiredOn: string): { month: string; amountFils: number }[] {
  if (costFils <= 0 || lifeMonths <= 0) return [];
  const per = Math.floor(costFils / lifeMonths);
  let y = +acquiredOn.slice(0, 4);
  let m = +acquiredOn.slice(5, 7);
  const out: { month: string; amountFils: number }[] = [];
  for (let i = 0; i < lifeMonths; i++) {
    out.push({ month: `${y}-${String(m).padStart(2, "0")}`, amountFils: i === lifeMonths - 1 ? costFils - per * (lifeMonths - 1) : per });
    if (++m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Registers every purchase posted to a fixed-asset account (1500–1589) that is not in the register yet, and keeps cost and date in step. */
export async function syncAssetRegister(db: Db): Promise<void> {
  const [settings] = await db.select({ life: schema.financeSettings.assetLifeMonths }).from(schema.financeSettings).limit(1);
  const life = settings?.life ?? 12;
  const accounts = (await db.select().from(schema.glAccounts)).filter(isFixedAssetAccount).map((a) => a.id);
  if (accounts.length === 0) return;
  const assets = await db.select().from(schema.fixedAssets);
  const bought = await db
    .select({ id: schema.expenses.id, name: schema.expenses.description, date: schema.expenses.date, amount: schema.expenses.amountFils })
    .from(schema.expenses)
    .innerJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.expenses.categoryId))
    .where(inArray(schema.expenseCategories.accountId, accounts));
  const billed = await db
    .select({ id: schema.bills.id, name: schema.bills.description, date: schema.bills.date, amount: schema.bills.amountFils, direct: schema.bills.accountId, viaCategory: schema.expenseCategories.accountId })
    .from(schema.bills)
    .leftJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.bills.categoryId));
  const wanted = [
    ...bought.map((e) => ({ ...e, key: "expenseId" as const })),
    ...billed.filter((b) => accounts.includes(b.direct ?? b.viaCategory ?? "")).map((b) => ({ id: b.id, name: b.name, date: b.date, amount: b.amount, key: "billId" as const })),
  ];
  for (const w of wanted) {
    const existing = assets.find((a) => a[w.key] === w.id);
    if (!existing) await db.insert(schema.fixedAssets).values({ name: w.name, acquiredOn: w.date, costFils: w.amount, lifeMonths: life, [w.key]: w.id });
    else if (existing.costFils !== w.amount || existing.acquiredOn !== w.date) await db.update(schema.fixedAssets).set({ costFils: w.amount, acquiredOn: w.date }).where(eq(schema.fixedAssets.id, existing.id));
  }
  // A purchase moved to another kind of account is no longer a fixed asset.
  const keep = new Set(wanted.map((w) => `${w.key}:${w.id}`));
  for (const a of assets) {
    const key = a.expenseId ? `expenseId:${a.expenseId}` : a.billId ? `billId:${a.billId}` : null;
    if (key && !keep.has(key)) await db.delete(schema.fixedAssets).where(eq(schema.fixedAssets.id, a.id));
  }
}

async function wantedRows(db: Db, today: string): Promise<Want[]> {
  const thisMonth = today.slice(0, 7);
  const out: Want[] = [];

  // Recurring costs in a running-cost category.
  const contracts = await db
    .select({ c: schema.recurringCosts, type: schema.glAccounts.type })
    .from(schema.recurringCosts)
    .innerJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.recurringCosts.categoryId))
    .innerJoin(schema.glAccounts, eq(schema.glAccounts.id, schema.expenseCategories.accountId));
  const rates = contracts.length ? await db.select().from(schema.recurringCostRates) : [];
  for (const { c, type } of contracts) {
    if (type !== "expense" || c.startDate.slice(0, 7) > thisMonth) continue;
    const segments = rateSegments(
      rates.filter((r) => r.contractId === c.id),
      c.startDate,
      c.endDate,
    );
    for (const [month, v] of accrueByMonth(segments, c.startDate, monthEnd(thisMonth))) {
      const amountFils = Math.round(v);
      if (amountFils > 0) out.push({ kind: "accrual", refId: c.id, month, amountFils });
    }
  }

  // Expenses paid for a period (not contract payments), in a running-cost category.
  const prepaid = await db
    .select({ e: schema.expenses, type: schema.glAccounts.type })
    .from(schema.expenses)
    .innerJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.expenses.categoryId))
    .innerJoin(schema.glAccounts, eq(schema.glAccounts.id, schema.expenseCategories.accountId))
    .where(and(isNotNull(schema.expenses.periodFrom), isNotNull(schema.expenses.periodTo), isNotNull(schema.expenses.accountId)));
  for (const { e, type } of prepaid) {
    if (type !== "expense" || e.contractId || !e.periodFrom || !e.periodTo) continue;
    for (const [month, v] of spreadByMonth(e.amountFils, e.periodFrom, e.periodTo, e.periodFrom, e.periodTo)) {
      if (month <= thisMonth && v > 0) out.push({ kind: "amortization", refId: e.id, month, amountFils: Math.round(v) });
    }
  }

  // Fixed assets, until fully written off or disposed of.
  for (const a of await db.select().from(schema.fixedAssets)) {
    const last = a.disposedOn ? a.disposedOn.slice(0, 7) : thisMonth;
    for (const row of depreciationPlan(a.costFils, a.lifeMonths, a.acquiredOn)) {
      if (row.month <= thisMonth && row.month <= last && row.amountFils > 0) out.push({ kind: "depreciation", refId: a.id, ...row });
    }
  }
  return out;
}

/**
 * Brings the monthly postings up to date. Returns how many months were added, changed or removed.
 * Safe to call as often as needed: when nothing has changed it posts nothing.
 */
export async function syncSchedules(db: Db, today: string, userId?: string | null): Promise<number> {
  await ensureInventoryCategory(db);
  await syncAssetRegister(db);
  const [settings] = await db.select({ locked: schema.financeSettings.lockedThrough }).from(schema.financeSettings).limit(1);
  const locked = settings?.locked ?? null;
  const open = (month: string) => !locked || monthEnd(month) > locked;
  const want = await wantedRows(db, today);
  const have = await db.select().from(schema.ledgerSchedules);
  const key = (r: { kind: string; refId: string; month: string }) => `${r.kind}:${r.refId}:${r.month}`;
  const wantBy = new Map(want.map((w) => [key(w), w]));
  const haveBy = new Map(have.map((h) => [key(h), h]));
  let changed = 0;
  for (const w of want) {
    const h = haveBy.get(key(w));
    if (!open(w.month)) continue;
    if (!h) {
      const [row] = await db.insert(schema.ledgerSchedules).values(w).returning({ id: schema.ledgerSchedules.id });
      await syncLedger(db, w.kind, row.id, userId);
      changed++;
    } else if (h.amountFils !== w.amountFils) {
      await db.update(schema.ledgerSchedules).set({ amountFils: w.amountFils }).where(eq(schema.ledgerSchedules.id, h.id));
      await syncLedger(db, w.kind, h.id, userId);
      changed++;
    }
  }
  for (const h of have) {
    if (wantBy.has(key(h)) || !open(h.month)) continue;
    await db.delete(schema.ledgerSchedules).where(eq(schema.ledgerSchedules.id, h.id));
    await syncLedger(db, h.kind as Want["kind"], h.id, userId);
    changed++;
  }
  await db.insert(schema.financeSettings).values({ id: 1, openingDate: today, schedulesThrough: today }).onConflictDoUpdate({ target: schema.financeSettings.id, set: { schedulesThrough: today } });
  return changed;
}

/**
 * Runs syncSchedules the first time it is needed each day (reports call this before reading the
 * ledger). Only one request wins the day's run; the very first run also re-checks every record, so
 * records saved before these rules existed are brought into line.
 */
export async function ensureSchedules(db: Db, today: string): Promise<void> {
  const [settings] = await db.select({ through: schema.financeSettings.schedulesThrough }).from(schema.financeSettings).limit(1);
  if (settings?.through === today) return;
  const claimed = await db
    .insert(schema.financeSettings)
    .values({ id: 1, openingDate: today, schedulesThrough: today })
    .onConflictDoUpdate({ target: schema.financeSettings.id, set: { schedulesThrough: today }, setWhere: sql`${schema.financeSettings.schedulesThrough} is distinct from ${today}` })
    .returning({ id: schema.financeSettings.id });
  if (claimed.length === 0) return;
  await syncSchedules(db, today);
  if (!settings?.through) await syncAll(db);
}

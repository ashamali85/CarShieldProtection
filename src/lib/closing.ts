import "server-only";
import { eq } from "drizzle-orm";
import { schema } from "@/db";
import type { Db } from "@/db";
import { accountBalances, postEntry, reverseEntry, systemAccount, type LineInput } from "@/lib/ledger";
import { liveEntries } from "@/lib/posting";

/**
 * Year-end. Closing a year moves its profit (or loss) out of the income and cost accounts into
 * Retained earnings, and closes the books through 31 December. The profit can then be shared out
 * to the partners' current accounts by their ownership.
 */

export type CloseResult = { ok: true; profitFils: number } | { ok: false; reason: "exists" | "missing" | "ownership" | "allocated" };

export async function closeYear(db: Db, year: number, userId?: string | null): Promise<CloseResult> {
  const [done] = await db.select({ id: schema.yearClosings.id }).from(schema.yearClosings).where(eq(schema.yearClosings.year, year)).limit(1);
  if (done) return { ok: false, reason: "exists" };
  const end = `${year}-12-31`;
  const all = await accountBalances(db, { from: `${year}-01-01`, to: end, exclude: ["closing"] });
  const pl = all.filter((a) => (a.type === "revenue" || a.type === "expense") && a.balance !== 0);
  const profit = pl.reduce((n, a) => n - a.balance, 0);
  const [row] = await db.insert(schema.yearClosings).values({ year, profitFils: profit, createdById: userId ?? null }).returning({ id: schema.yearClosings.id });
  if (pl.length > 0) {
    const retained = await systemAccount(db, "retained_earnings");
    const lines: LineInput[] = pl.map((a) => (a.balance > 0 ? { accountId: a.id, credit: a.balance } : { accountId: a.id, debit: -a.balance }));
    if (profit > 0) lines.push({ accountId: retained.id, credit: profit });
    if (profit < 0) lines.push({ accountId: retained.id, debit: -profit });
    await postEntry(db, { date: end, memo: `Year ${year} closed`, sourceType: "closing", sourceId: row.id, userId, lines });
  }
  const [s] = await db.select({ locked: schema.financeSettings.lockedThrough }).from(schema.financeSettings).limit(1);
  if (!s?.locked || s.locked < end) await db.insert(schema.financeSettings).values({ id: 1, openingDate: end, lockedThrough: end }).onConflictDoUpdate({ target: schema.financeSettings.id, set: { lockedThrough: end } });
  return { ok: true, profitFils: profit };
}

/** Shares a closed year's profit (or loss) between the active partners by ownership; the last partner takes the rounding. */
export async function allocateProfit(db: Db, closingId: string, userId?: string | null): Promise<CloseResult> {
  const [c] = await db.select().from(schema.yearClosings).where(eq(schema.yearClosings.id, closingId)).limit(1);
  if (!c) return { ok: false, reason: "missing" };
  if (c.allocated) return { ok: false, reason: "allocated" };
  const partners = (await db.select().from(schema.partners).orderBy(schema.partners.createdAt, schema.partners.id)).filter((p) => p.active && p.ownershipBp > 0);
  if (partners.reduce((n, p) => n + p.ownershipBp, 0) !== 10000) return { ok: false, reason: "ownership" };
  const amount = Math.abs(c.profitFils);
  if (amount > 0) {
    const retained = await systemAccount(db, "retained_earnings");
    let left = amount;
    const shares = partners.map((p, i) => {
      const share = i === partners.length - 1 ? left : Math.floor((amount * p.ownershipBp) / 10000);
      left -= share;
      return { accountId: p.currentAccountId, share };
    }).filter((x) => x.share > 0);
    const lines: LineInput[] = c.profitFils > 0 ? [{ accountId: retained.id, debit: amount }, ...shares.map((x) => ({ accountId: x.accountId, credit: x.share }))] : [...shares.map((x) => ({ accountId: x.accountId, debit: x.share })), { accountId: retained.id, credit: amount }];
    await postEntry(db, { date: `${c.year}-12-31`, memo: `Year ${c.year} ${c.profitFils > 0 ? "profit" : "loss"} shared between partners`, sourceType: "allocation", sourceId: c.id, userId, lines });
  }
  await db.update(schema.yearClosings).set({ allocated: true }).where(eq(schema.yearClosings.id, closingId));
  return { ok: true, profitFils: c.profitFils };
}

/** Undoes the sharing-out only. */
export async function undoAllocation(db: Db, closingId: string, userId?: string | null): Promise<void> {
  for (const e of await liveEntries(db, "allocation", closingId)) await reverseEntry(db, e.id, { date: e.date, memo: `Reversal of ${e.code}`, userId });
  await db.update(schema.yearClosings).set({ allocated: false }).where(eq(schema.yearClosings.id, closingId));
}

/** Reopens a closed year: the closing (and any sharing-out) is reversed. The lock date is left for the user to move. */
export async function reopenYear(db: Db, closingId: string, userId?: string | null): Promise<void> {
  await undoAllocation(db, closingId, userId);
  for (const e of await liveEntries(db, "closing", closingId)) await reverseEntry(db, e.id, { date: e.date, memo: `Reversal of ${e.code}`, userId });
  await db.delete(schema.yearClosings).where(eq(schema.yearClosings.id, closingId));
}

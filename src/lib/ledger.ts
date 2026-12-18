import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, lt, lte, notInArray, sql } from "drizzle-orm";
import { schema } from "@/db";
import type { Db } from "@/db";
import type { GlAccount, GlAccountType } from "@/db/schema";
import { nextDocCode } from "@/lib/doc-numbers";

/**
 * The general ledger. Every money event in the app ends up here as a journal entry whose debits
 * equal its credits; all accounting reports are read from these entries and nothing else.
 *
 * Amounts are whole fils. A balance is debits minus credits, so assets and expenses are normally
 * positive and liabilities, equity and revenue normally negative ("credit balances").
 */

export const ACCOUNT_TYPES: readonly GlAccountType[] = ["asset", "liability", "equity", "revenue", "expense"];
/** Account types whose normal balance is a debit. */
const DEBIT_NORMAL: ReadonlySet<GlAccountType> = new Set(["asset", "expense"]);
/** A balance shown the way people read it: positive when it is on the account's normal side. */
export const naturalBalance = (type: GlAccountType, balance: number) => (DEBIT_NORMAL.has(type) || balance === 0 ? balance : -balance);

/** The first digit each type's codes start with (expenses use 5 and 6). */
export const CODE_PREFIX: Record<GlAccountType, string[]> = { asset: ["1"], liability: ["2"], equity: ["3"], revenue: ["4"], expense: ["5", "6"] };

export type LineInput = { accountId: string; debit?: number; credit?: number; memo?: string | null };
export type EntryInput = {
  date: string;
  memo?: string | null;
  /** What created the entry ("manual", "expense", "invoice", …) and that record's id. */
  sourceType?: string;
  sourceId?: string | null;
  reversesId?: string | null;
  userId?: string | null;
  lines: LineInput[];
};

export class LedgerError extends Error {
  constructor(public reason: "empty" | "amount" | "unbalanced") {
    super(`Ledger entry rejected: ${reason}`);
  }
}

/** Checks an entry before it is written: at least two lines, whole positive amounts on one side each, debits = credits. */
export function validateLines(lines: LineInput[]): { debit: number; credit: number } {
  if (lines.length < 2) throw new LedgerError("empty");
  let debit = 0;
  let credit = 0;
  for (const l of lines) {
    const d = l.debit ?? 0;
    const c = l.credit ?? 0;
    if (!Number.isSafeInteger(d) || !Number.isSafeInteger(c) || d < 0 || c < 0 || d > 0 === c > 0) throw new LedgerError("amount");
    debit += d;
    credit += c;
  }
  if (debit !== credit) throw new LedgerError("unbalanced");
  return { debit, credit };
}

/**
 * Posts one balanced entry. The entry and all its lines are written by a single statement, so it is
 * either saved whole or not at all; the database checks the balance again as it saves.
 */
export async function postEntry(db: Db, input: EntryInput): Promise<{ id: string; code: string }> {
  validateLines(input.lines);
  const id = randomUUID();
  const code = await nextDocCode(db, "journal");
  const rows = input.lines.map((l, i) => sql`(${l.accountId}::uuid, ${l.debit ?? 0}::int, ${l.credit ?? 0}::int, ${l.memo ?? null}::text, ${i + 1}::int)`);
  await db.execute(sql`
    with e as (
      insert into journal_entries (id, code, date, memo, source_type, source_id, reverses_id, created_by_id)
      values (${id}::uuid, ${code}, ${input.date}::date, ${input.memo ?? null}, ${input.sourceType ?? "manual"}, ${input.sourceId ?? null}::uuid, ${input.reversesId ?? null}::uuid, ${input.userId ?? null}::uuid)
      returning id
    )
    insert into journal_lines (entry_id, account_id, debit_fils, credit_fils, memo, line_no)
    select e.id, v.account_id, v.debit, v.credit, v.memo, v.n
    from e, (values ${sql.join(rows, sql`, `)}) as v(account_id, debit, credit, memo, n)`);
  return { id, code };
}

/** Cancels an entry by posting its mirror image (debits and credits swapped) on the given date. */
export async function reverseEntry(db: Db, entryId: string, opts: { date: string; memo?: string | null; userId?: string | null }): Promise<{ id: string; code: string } | null> {
  const [entry] = await db.select().from(schema.journalEntries).where(eq(schema.journalEntries.id, entryId)).limit(1);
  if (!entry) return null;
  const lines = await db.select().from(schema.journalLines).where(eq(schema.journalLines.entryId, entryId)).orderBy(asc(schema.journalLines.lineNo));
  return postEntry(db, {
    date: opts.date,
    memo: opts.memo ?? entry.memo,
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    reversesId: entry.id,
    userId: opts.userId,
    lines: lines.map((l) => ({ accountId: l.accountId, debit: l.creditFils, credit: l.debitFils, memo: l.memo })),
  });
}

export type AccountBalance = GlAccount & { debit: number; credit: number; balance: number };

/**
 * Every account with its total debits, credits and balance (debits − credits) for entries dated
 * within the given range. Leave `from` out for balances as at `to`.
 */
export async function accountBalances(db: Db, range: { from?: string; to?: string; exclude?: string[] } = {}): Promise<AccountBalance[]> {
  const sums = await db
    .select({
      accountId: schema.journalLines.accountId,
      debit: sql<string>`coalesce(sum(${schema.journalLines.debitFils}), 0)`,
      credit: sql<string>`coalesce(sum(${schema.journalLines.creditFils}), 0)`,
    })
    .from(schema.journalLines)
    .innerJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.journalLines.entryId))
    .where(
      and(
        range.from ? gte(schema.journalEntries.date, range.from) : undefined,
        range.to ? lte(schema.journalEntries.date, range.to) : undefined,
        range.exclude?.length ? notInArray(schema.journalEntries.sourceType, range.exclude) : undefined,
      ),
    )
    .groupBy(schema.journalLines.accountId);
  const byId = new Map(sums.map((s) => [s.accountId, { debit: Number(s.debit), credit: Number(s.credit) }]));
  const accounts = await db.select().from(schema.glAccounts).orderBy(asc(schema.glAccounts.code));
  return accounts.map((a) => {
    const s = byId.get(a.id) ?? { debit: 0, credit: 0 };
    return { ...a, ...s, balance: s.debit - s.credit };
  });
}

export type TrialBalance = {
  rows: (AccountBalance & { debitBalance: number; creditBalance: number })[];
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
  /** The accounting equation as at the date: assets = liabilities + equity (profit so far counts as equity). */
  assets: number;
  liabilities: number;
  equity: number;
  profit: number;
  equationHolds: boolean;
};

/** The trial balance as at a date: each account's closing balance in the debit or the credit column. */
export async function trialBalance(db: Db, asAt: string): Promise<TrialBalance> {
  const all = await accountBalances(db, { to: asAt });
  const rows = all.filter((a) => a.balance !== 0).map((a) => ({ ...a, debitBalance: a.balance > 0 ? a.balance : 0, creditBalance: a.balance < 0 ? -a.balance : 0 }));
  const totalDebit = rows.reduce((n, r) => n + r.debitBalance, 0);
  const totalCredit = rows.reduce((n, r) => n + r.creditBalance, 0);
  const of = (type: GlAccountType) => all.filter((a) => a.type === type).reduce((n, a) => n + naturalBalance(type, a.balance), 0);
  const assets = of("asset");
  const liabilities = of("liability");
  const profit = of("revenue") - of("expense");
  const equity = of("equity") + profit;
  return { rows, totalDebit, totalCredit, balanced: totalDebit === totalCredit, assets, liabilities, equity, profit, equationHolds: assets === liabilities + equity };
}

export type LedgerLine = { id: string; date: string; code: string; entryId: string; memo: string | null; lineMemo: string | null; sourceType: string; debit: number; credit: number; running: number };

/** One account's movements in a date range, with the balance brought forward and a running balance. */
export async function accountLedger(db: Db, accountId: string, from: string, to: string): Promise<{ opening: number; lines: LedgerLine[]; closing: number }> {
  const [before] = await db
    .select({ balance: sql<string>`coalesce(sum(${schema.journalLines.debitFils}), 0) - coalesce(sum(${schema.journalLines.creditFils}), 0)` })
    .from(schema.journalLines)
    .innerJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.journalLines.entryId))
    .where(and(eq(schema.journalLines.accountId, accountId), lt(schema.journalEntries.date, from)));
  const opening = Number(before?.balance ?? 0);
  const rows = await db
    .select({
      id: schema.journalLines.id,
      date: schema.journalEntries.date,
      code: schema.journalEntries.code,
      entryId: schema.journalEntries.id,
      memo: schema.journalEntries.memo,
      lineMemo: schema.journalLines.memo,
      sourceType: schema.journalEntries.sourceType,
      debit: schema.journalLines.debitFils,
      credit: schema.journalLines.creditFils,
    })
    .from(schema.journalLines)
    .innerJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.journalLines.entryId))
    .where(and(eq(schema.journalLines.accountId, accountId), gte(schema.journalEntries.date, from), lte(schema.journalEntries.date, to)))
    .orderBy(asc(schema.journalEntries.date), asc(schema.journalEntries.createdAt), asc(schema.journalEntries.code), asc(schema.journalLines.lineNo));
  let running = opening;
  const lines = rows.map((r) => ({ ...r, running: (running += r.debit - r.credit) }));
  return { opening, lines, closing: running };
}

/** The account the app posts to for a fixed purpose (receivables, inventory, …). Throws if the chart is damaged. */
export async function systemAccount(db: Db, key: string): Promise<GlAccount> {
  const [a] = await db.select().from(schema.glAccounts).where(eq(schema.glAccounts.systemKey, key)).limit(1);
  if (!a) throw new Error(`Ledger account "${key}" is missing from the chart of accounts.`);
  return a;
}

/** The next free code in a range, stepping by 10 (e.g. 6100, 6110, …), or null when the range is full. */
export async function nextAccountCode(db: Db, from: number, to: number): Promise<string | null> {
  const used = new Set((await db.select({ code: schema.glAccounts.code }).from(schema.glAccounts)).map((a) => a.code));
  for (let n = from; n <= to; n += 10) if (!used.has(String(n))) return String(n);
  for (let n = from; n <= to; n++) if (!used.has(String(n))) return String(n);
  return null;
}

/** The date the books are closed through (nothing may be posted on or before it), or null. */
export async function lockedThrough(db: Db): Promise<string | null> {
  const [s] = await db.select({ d: schema.financeSettings.lockedThrough }).from(schema.financeSettings).limit(1);
  return s?.d ?? null;
}

/** The day after a "YYYY-MM-DD" date. */
export const dayAfter = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** True when a date falls inside the closed period (new records may not be dated there). */
export async function isClosed(db: Db, date: string): Promise<boolean> {
  const lock = await lockedThrough(db);
  return !!lock && date <= lock;
}

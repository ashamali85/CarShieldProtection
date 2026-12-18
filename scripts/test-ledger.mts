/**
 * Checks the general ledger rules against a throwaway local database:
 *   rm -rf .pglite-test && DATABASE_URL=pglite://./.pglite-test npm run db:migrate
 *   DATABASE_URL=pglite://./.pglite-test NODE_OPTIONS=--conditions=react-server npx tsx scripts/test-ledger.mts
 */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq, sql } from "drizzle-orm";
import * as schema from "../src/db/schema";
import type { Db } from "../src/db";
import { accountBalances, accountLedger, LedgerError, postEntry, reverseEntry, systemAccount, trialBalance } from "../src/lib/ledger";

const url = process.env.DATABASE_URL ?? "";
if (!url.startsWith("pglite://")) throw new Error("Run this against a local pglite:// database only.");
const client = new PGlite(url.slice("pglite://".length));
const db = drizzle(client, { schema }) as unknown as Db;

let failed = 0;
const ok = (cond: boolean, what: string) => {
  console.log(cond ? "✓" : "✗", what);
  if (!cond) failed++;
};
const rejects = async (fn: () => Promise<unknown>, what: string, match?: RegExp) => {
  try {
    await fn();
    ok(false, `${what} (was accepted)`);
  } catch (e) {
    const msg = String((e as { cause?: unknown }).cause ?? e) + String(e);
    ok(!match || match.test(msg), `${what}${match && !match.test(msg) ? ` (wrong error: ${msg.slice(0, 160)})` : ""}`);
  }
};

const accounts = await db.select().from(schema.glAccounts);
ok(accounts.length >= 25, `chart of accounts seeded (${accounts.length} accounts)`);
ok(new Set(accounts.map((a) => a.code)).size === accounts.length, "account codes are unique");
const cats = await db.select().from(schema.expenseCategories);
const operating = cats.filter((c) => c.kind === "operating" && !c.code.startsWith("petty_cash") && !c.code.startsWith("visa_payment") && !["pifss_payment", "eos_payment"].includes(c.code));
ok(operating.length > 0 && operating.every((c) => c.accountId), `every running-cost category has an expense account (${operating.length})`);
ok(operating.every((c) => accounts.find((a) => a.id === c.accountId)?.type === "expense"), "those accounts are expense accounts");
const equipment = cats.find((c) => c.code === "equipment");
ok(!equipment || accounts.find((a) => a.id === equipment.accountId)?.systemKey === "fixed_assets", "equipment category points at fixed assets");

const receivable = await systemAccount(db, "receivable");
const sales = await systemAccount(db, "sales");
const capital = await systemAccount(db, "capital");
const inventory = await systemAccount(db, "inventory");

const e1 = await postEntry(db, { date: "2026-10-01", memo: "Test sale", sourceType: "test", lines: [{ accountId: receivable.id, debit: 550_000 }, { accountId: sales.id, credit: 550_000 }] });
ok(/^JE-\d{4}-\d{4}$/.test(e1.code), `entry numbered ${e1.code}`);
await postEntry(db, {
  date: "2026-10-05",
  memo: "Three-way split",
  sourceType: "test",
  lines: [{ accountId: inventory.id, debit: 1_000_001 }, { accountId: receivable.id, debit: 333 }, { accountId: capital.id, credit: 1_000_334 }],
});

await rejects(() => postEntry(db, { date: "2026-10-06", lines: [{ accountId: receivable.id, debit: 100 }, { accountId: sales.id, credit: 99 }] }), "unbalanced entry refused by the app", /unbalanced/);
await rejects(() => postEntry(db, { date: "2026-10-06", lines: [{ accountId: receivable.id, debit: 100 }] }), "one-line entry refused", /empty/);
await rejects(() => postEntry(db, { date: "2026-10-06", lines: [{ accountId: receivable.id, debit: 100, credit: 100 }, { accountId: sales.id, credit: 0 }] }), "line with both or neither side refused", /amount/);
await rejects(() => postEntry(db, { date: "2026-10-06", lines: [{ accountId: receivable.id, debit: 10.5 }, { accountId: sales.id, credit: 10.5 }] }), "fractions of a fils refused", /amount/);
ok(new LedgerError("empty") instanceof Error, "ledger errors are errors");

// The database's own guards, bypassing the app.
const [entry] = await db.insert(schema.journalEntries).values({ code: "JE-TEST-RAW", date: "2026-10-07" }).returning();
await rejects(
  () => db.insert(schema.journalLines).values([{ entryId: entry.id, lineNo: 1, accountId: receivable.id, debitFils: 500 }, { entryId: entry.id, lineNo: 2, accountId: sales.id, creditFils: 400 }]),
  "unbalanced lines refused by the database itself",
  /not balanced/,
);
await rejects(() => db.insert(schema.journalLines).values({ entryId: entry.id, lineNo: 1, accountId: receivable.id, debitFils: 500 }), "single unmatched line refused by the database", /not balanced/);
await rejects(() => db.insert(schema.journalLines).values([{ entryId: entry.id, lineNo: 1, accountId: receivable.id, debitFils: -5 }, { entryId: entry.id, lineNo: 2, accountId: sales.id, creditFils: -5 }]), "negative amounts refused by the database", /one_side/);
const [line] = await db.select().from(schema.journalLines).where(eq(schema.journalLines.entryId, e1.id)).limit(1);
await rejects(() => db.update(schema.journalLines).set({ debitFils: 1 }).where(eq(schema.journalLines.id, line.id)), "posted line cannot be edited", /cannot be changed/);
await rejects(() => db.delete(schema.journalLines).where(eq(schema.journalLines.id, line.id)), "posted line cannot be deleted", /cannot be changed/);
await rejects(() => db.delete(schema.journalEntries).where(eq(schema.journalEntries.id, e1.id)), "posted entry cannot be deleted");
await rejects(() => db.delete(schema.glAccounts).where(eq(schema.glAccounts.id, receivable.id)), "account with entries cannot be deleted");
const [{ n }] = (await db.execute(sql`select count(*)::int as n from journal_lines where entry_id = ${entry.id}`)).rows as { n: number }[];
ok(n === 0, "nothing from the refused inserts was saved");

let tb = await trialBalance(db, "2026-12-31");
ok(tb.balanced && tb.totalDebit === 1_550_334, `trial balance balances (${tb.totalDebit} = ${tb.totalCredit})`);
ok(tb.equationHolds && tb.assets === 1_550_334 && tb.equity === 1_550_334 && tb.profit === 550_000, "assets = liabilities + equity, with profit counted in equity");
ok((await trialBalance(db, "2026-10-02")).totalDebit === 550_000, "trial balance respects the as-at date");

const rev = await reverseEntry(db, e1.id, { date: "2026-10-10" });
ok(!!rev, "reversal posted");
tb = await trialBalance(db, "2026-12-31");
ok(tb.balanced && tb.profit === 0 && tb.equationHolds, "after reversing the sale: still balanced, profit back to zero");
const ledger = await accountLedger(db, receivable.id, "2026-10-05", "2026-10-31");
ok(ledger.opening === 550_000 && ledger.lines.length === 2 && ledger.closing === 333, `account ledger: opening ${ledger.opening}, ${ledger.lines.length} lines, closing ${ledger.closing}`);
ok(ledger.lines[0].running === 550_333 && ledger.lines[1].running === 333, "running balance is carried line by line");
const period = await accountBalances(db, { from: "2026-10-05", to: "2026-10-31" });
ok(period.find((a) => a.id === receivable.id)?.balance === 333 - 550_000, "balances for a date range count only that range");

await client.close();
console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll ledger checks passed");
process.exit(failed ? 1 : 0);

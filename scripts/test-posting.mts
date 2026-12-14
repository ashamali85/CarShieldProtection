/**
 * Checks that saving, changing and deleting records keeps the ledger right, and that the SQL used to
 * post past history follows the same rules as the app:
 *   rm -rf .pglite-test && DATABASE_URL=pglite://./.pglite-test npm run db:migrate
 *   DATABASE_URL=pglite://./.pglite-test NODE_OPTIONS=--conditions=react-server npx tsx scripts/test-posting.mts
 */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
import * as schema from "../src/db/schema";
import type { Db } from "../src/db";
import { trialBalance } from "../src/lib/ledger";
import { openingBalanceOf, resyncCategories, setOpeningBalance, syncAll, syncLedger } from "../src/lib/posting";

const url = process.env.DATABASE_URL ?? "";
if (!url.startsWith("pglite://")) throw new Error("Run this against a local pglite:// database only.");
const client = new PGlite(url.slice("pglite://".length));
const db = drizzle(client, { schema }) as unknown as Db;
let failed = 0;
const ok = (c: boolean, what: string) => {
  console.log(c ? "✓" : "✗", what);
  if (!c) failed++;
};
const bal = async () => Object.fromEntries((await client.query<{ code: string; b: string }>("select a.code, (sum(l.debit_fils)-sum(l.credit_fils))::bigint b from journal_lines l join gl_accounts a on a.id=l.account_id group by a.code")).rows.map((r) => [r.code, Number(r.b)]));
const acct = async (code: string) => (await db.select().from(schema.glAccounts).where(eq(schema.glAccounts.code, code)).limit(1))[0];

await client.exec(`
insert into gl_accounts (code,name_en,name_ar,type,money_kind) values ('1010','Bank','بنك','asset','bank'),('1060','Petty cash','نثرية','asset','petty_cash');
insert into gl_accounts (code,name_en,name_ar,type) values ('3010','Cap A','أ','equity'),('3020','Cap B','ب','equity'),('3110','Cur A','أ','equity'),('3120','Cur B','ب','equity');
insert into partners (name,name_ar,ownership_bp,capital_account_id,current_account_id) values
 ('A','أ',5000,(select id from gl_accounts where code='3010'),(select id from gl_accounts where code='3110')),
 ('B','ب',5000,(select id from gl_accounts where code='3020'),(select id from gl_accounts where code='3120'));
insert into payment_method_accounts (method, account_id) select m::payment_method, (select id from gl_accounts where code=c) from (values ('cash','1050'),('transfer','1010'),('wamd','1010'),('knet','1150'),('card','1150'),('link','1150')) v(m,c);
insert into expense_categories (code,name_en,name_ar,kind,account_id) values ('petty_cash_x','Petty cash','نثرية','operating',(select id from gl_accounts where code='1060')),('fitout','Fit-out','تجهيز','asset',(select id from gl_accounts where system_key='unclassified'));
insert into customers (id,name,phone) values ('11111111-1111-4111-8111-111111111111','C','1');
insert into vehicles (id,customer_id,make,model,plate_number) values ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','M','X','1');
insert into jobs (id,customer_id,vehicle_id,code) values ('33333333-3333-4333-8333-333333333331','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','JB-1'),('33333333-3333-4333-8333-333333333332','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','JB-2');
insert into invoices (id,job_id,subtotal_fils,discount_fils,total_fils,code,status,issued_at) values
 ('44444444-4444-4444-8444-444444444441','33333333-3333-4333-8333-333333333331',650000,100000,550000,'INV-1','paid','2026-11-11 21:30:00+00'),
 ('44444444-4444-4444-8444-444444444442','33333333-3333-4333-8333-333333333332',100000,0,100000,'INV-2','unpaid','2026-12-12 10:00:00+00');
insert into payments (id,invoice_id,amount_fils,method,paid_at,account_id) values
 ('66666666-6666-4666-8666-666666666661','44444444-4444-4444-8444-444444444441',300000,'transfer','2026-11-12 08:00:00+00',(select id from gl_accounts where code='1010')),
 ('66666666-6666-4666-8666-666666666662','44444444-4444-4444-8444-444444444441',250000,'link','2026-11-13 08:00:00+00',(select id from gl_accounts where system_key='clearing'));
insert into expenses (id,date,category_id,description,amount_fils,method,account_id) values
 ('77777777-7777-4777-8777-777777777771','2026-10-29',(select id from expense_categories where code='rent'),'Rent',1150000,'transfer',(select id from gl_accounts where code='1010')),
 ('77777777-7777-4777-8777-777777777772','2026-12-02',(select id from expense_categories where code='petty_cash_x'),'Petty load',100000,'transfer',(select id from gl_accounts where code='1010')),
 ('77777777-7777-4777-8777-777777777773','2026-12-03',(select id from expense_categories where code='fitout'),'Paint',200000,'knet',(select id from gl_accounts where code='1010'));
insert into cash_entries (id,date,kind,amount_fils,method,description,account_id) values
 ('55555555-5555-4555-8555-555555555551','2026-10-01','capital_in',25000000,'transfer','both',(select id from gl_accounts where code='1010')),
 ('55555555-5555-4555-8555-555555555552','2026-12-05','owner_drawing',40000,'transfer',null,(select id from gl_accounts where code='1010')),
 ('55555555-5555-4555-8555-555555555554','2026-12-07','loan_received',500000,'transfer',null,(select id from gl_accounts where code='1010')),
 ('55555555-5555-4555-8555-555555555555','2026-12-08','deposit_paid',300000,'transfer',null,(select id from gl_accounts where code='1010'));
insert into cash_entry_shares (cash_entry_id,partner_id,amount_fils) select '55555555-5555-4555-8555-555555555551', id, 12500000 from partners;
insert into cash_entry_shares (cash_entry_id,partner_id,amount_fils) select '55555555-5555-4555-8555-555555555552', id, 40000 from partners where name='A';
`);
await client.exec("begin;" + readFileSync("scripts/sql/post-history-to-ledger.sql", "utf8") + "commit;");
const [{ n: posted }] = (await client.query<{ n: number }>("select count(*)::int n from journal_entries")).rows;
ok(posted === 11, `history SQL posted 11 entries (${posted})`);
const before = await bal();

let r = await syncAll(db);
ok(r.checked === 11 && r.corrected === 0, `app rules agree with the history SQL: ${r.checked} checked, ${r.corrected} corrected`);
ok(JSON.stringify(await bal()) === JSON.stringify(before), "nothing moved");

// Change an amount: old entry reversed, new one posted.
await db.update(schema.expenses).set({ amountFils: 1200000 }).where(eq(schema.expenses.id, "77777777-7777-4777-8777-777777777771"));
ok(await syncLedger(db, "expense", "77777777-7777-4777-8777-777777777771"), "edited expense is re-posted");
let b = await bal();
ok(b["6100"] === 1200000 && b["1010"] === before["1010"] - 50000, "rent 1,200.000 and bank 50.000 lower");
ok(!(await syncLedger(db, "expense", "77777777-7777-4777-8777-777777777771")), "saving again without a change posts nothing");
const [{ n: e3 }] = (await client.query<{ n: number }>("select count(*)::int n from journal_entries where source_id='77777777-7777-4777-8777-777777777771'")).rows;
ok(e3 === 3, "history kept: original, reversal, new entry");

// Pay from another account.
await db.update(schema.expenses).set({ accountId: (await acct("1060")).id }).where(eq(schema.expenses.id, "77777777-7777-4777-8777-777777777773"));
await syncLedger(db, "expense", "77777777-7777-4777-8777-777777777773");
b = await bal();
ok(b["1060"] === 100000 - 200000 && b["1010"] === before["1010"] - 50000 + 200000, "expense moved from bank to petty cash");

// Reclassify a category: all its expenses follow.
const [fitout] = await db.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.code, "fitout"));
await db.update(schema.expenseCategories).set({ accountId: (await acct("1500")).id }).where(eq(schema.expenseCategories.id, fitout.id));
await resyncCategories(db, [fitout.id]);
b = await bal();
ok(b["1500"] === 200000 && (b["1990"] ?? 0) === 0, "category pointed at equipment: 200.000 moved out of 'To be classified'");

// Delete a record: its entry is reversed.
await db.delete(schema.cashEntries).where(eq(schema.cashEntries.id, "55555555-5555-4555-8555-555555555554"));
ok(await syncLedger(db, "cash", "55555555-5555-4555-8555-555555555554"), "deleted loan entry is reversed");
b = await bal();
ok((b["2500"] ?? 0) === 0, "loan balance back to zero");

// Invoice changed after posting.
await db.update(schema.invoices).set({ subtotalFils: 120000, totalFils: 120000 }).where(eq(schema.invoices.id, "44444444-4444-4444-8444-444444444442"));
await syncLedger(db, "invoice", "44444444-4444-4444-8444-444444444442");
b = await bal();
ok(b["1200"] === 120000 && b["4000"] === -(650000 + 120000), "adjusted invoice re-posted");

// Transfer: customer payments arriving at the bank.
const clearing = (await db.select().from(schema.glAccounts).where(eq(schema.glAccounts.systemKey, "clearing")))[0];
const [tr] = await db.insert(schema.transfers).values({ date: "2026-12-14", fromAccountId: clearing.id, toAccountId: (await acct("1010")).id, amountFils: 250000 }).returning();
await syncLedger(db, "transfer", tr.id);
b = await bal();
ok((b["1150"] ?? 0) === 0, "transfer cleared 'payments on the way'");
await db.delete(schema.transfers).where(eq(schema.transfers.id, tr.id));
await syncLedger(db, "transfer", tr.id);
ok((await bal())["1150"] === 250000, "deleting the transfer puts it back");

// Opening balances.
const bank = await acct("1010");
const bankBefore = (await bal())["1010"];
await setOpeningBalance(db, bank, 750000, "2026-10-01");
ok((await bal())["1010"] === bankBefore + 750000 && (await openingBalanceOf(db, bank))?.amountFils === 750000, "opening balance posted");
await setOpeningBalance(db, bank, 500000, "2026-10-01");
ok((await bal())["1010"] === bankBefore + 500000 && (await bal())["3950"] === -500000, "opening balance changed (old one reversed)");
await setOpeningBalance(db, bank, 0, "2026-10-01");
ok((await bal())["1010"] === bankBefore && (await openingBalanceOf(db, bank)) === null, "opening balance removed");
await setOpeningBalance(db, bank, -20000, "2026-10-01");
ok((await bal())["1010"] === bankBefore - 20000, "overdrawn opening balance");
await setOpeningBalance(db, bank, 0, "2026-10-01");

// Capital without a partner cannot be posted; with one it is.
const [cap] = await db.insert(schema.cashEntries).values({ date: "2026-12-10", kind: "capital_in", amountFils: 1000000, method: "transfer", accountId: bank.id }).returning();
ok(!(await syncLedger(db, "cash", cap.id)), "capital with no partner is held back");
const [pb] = await db.select().from(schema.partners).where(eq(schema.partners.name, "B"));
await db.insert(schema.cashEntryShares).values({ cashEntryId: cap.id, partnerId: pb.id, amountFils: 1000000 });
ok(await syncLedger(db, "cash", cap.id), "…and posted once the partner is known");
ok((await bal())["3020"] === -(12500000 + 1000000), "partner B capital 13,500.000");

r = await syncAll(db);
ok(r.corrected === 0, `full check finds nothing left to repair (${r.checked} records)`);
const tb = await trialBalance(db, "2026-12-31");
ok(tb.balanced && tb.equationHolds, `trial balance balances (${tb.totalDebit}) and the equation holds`);
const [{ n: unbalanced }] = (await client.query<{ n: number }>("select count(*)::int n from (select entry_id from journal_lines group by 1 having sum(debit_fils) <> sum(credit_fils)) x")).rows;
ok(unbalanced === 0, "every single entry balances");

await client.close();
console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll posting checks passed");
process.exit(failed ? 1 : 0);

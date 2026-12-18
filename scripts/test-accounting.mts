/**
 * Checks the second half of the accounting upgrade against a local database: supplier bills, stock
 * costing, month-by-month postings (rent, prepaid, depreciation), payroll, period lock, year-end
 * closing and profit sharing, and that the statements agree with each other.
 *   rm -rf .pglite-test && DATABASE_URL=pglite://./.pglite-test npm run db:migrate
 *   DATABASE_URL=pglite://./.pglite-test NODE_OPTIONS=--conditions=react-server npx tsx scripts/test-accounting.mts
 */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import * as schema from "../src/db/schema";
import type { Db } from "../src/db";
import { postEntry, trialBalance } from "../src/lib/ledger";
import { syncAll, syncLedger } from "../src/lib/posting";
import { createBill } from "../src/lib/bills";
import { costUncosted, moveStock } from "../src/lib/inventory";
import { depreciationPlan, syncSchedules } from "../src/lib/schedules";
import { allocateProfit, closeYear, reopenYear } from "../src/lib/closing";
import { balanceSheet, cashFlow, profitAndLoss } from "../src/lib/statements";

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
const cat = async (code: string) => (await db.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.code, code)).limit(1))[0];
const TODAY = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
const MONTH = TODAY.slice(0, 7);
const YEAR = +TODAY.slice(0, 4);
const monthsBack = (n: number) => {
  const d = new Date(Date.UTC(YEAR, +MONTH.slice(5) - 1 - n, 1));
  return d.toISOString().slice(0, 7);
};

await client.exec(`
insert into gl_accounts (code,name_en,name_ar,type,money_kind) values ('1010','Bank','بنك','asset','bank');
insert into gl_accounts (code,name_en,name_ar,type) values ('3010','Cap A','أ','equity'),('3020','Cap B','ب','equity'),('3110','Cur A','أ','equity'),('3120','Cur B','ب','equity');
insert into partners (name,name_ar,ownership_bp,capital_account_id,current_account_id) values
 ('A','أ',6000,(select id from gl_accounts where code='3010'),(select id from gl_accounts where code='3110')),
 ('B','ب',4000,(select id from gl_accounts where code='3020'),(select id from gl_accounts where code='3120'));
insert into payment_method_accounts (method, account_id) select m, (select id from gl_accounts where code='1010') from unnest(enum_range(null::payment_method)) m on conflict do nothing;
`);
const bank = await acct("1010");
const rent = await cat("rent");
const insurance = await cat("insurance");
const equipment = await cat("equipment");

// ---- Last year: one sale and one cost, so there is a year to close.
const sales = await acct("4000");
const rentAcct = await acct("6100");
await postEntry(db, { date: `${YEAR - 1}-06-30`, memo: "sale", lines: [{ accountId: bank.id, debit: 900000 }, { accountId: sales.id, credit: 900000 }] });
await postEntry(db, { date: `${YEAR - 1}-07-31`, memo: "rent", lines: [{ accountId: rentAcct.id, debit: 400000 }, { accountId: bank.id, credit: 400000 }] });

// ---- Supplier bill, part paid.
const bill = await createBill(db, { supplier: "Al Noor", date: TODAY, dueDate: TODAY, description: "Shop repairs", amountFils: 300000, categoryId: (await cat("maintenance")).id });
let b = await bal();
ok(b["2000"] === -300000 && b["6140"] === 300000, "bill: cost counted and owed to the supplier");
const [pay] = await db.insert(schema.billPayments).values({ billId: bill.id, date: TODAY, amountFils: 100000, method: "transfer", accountId: bank.id }).returning();
await syncLedger(db, "bill_payment", pay.id);
b = await bal();
ok(b["2000"] === -200000, "bill payment: 200.000 still owed");
const again = await createBill(db, { supplier: "al noor", date: TODAY, dueDate: TODAY, description: "More", amountFils: 1000, categoryId: (await cat("maintenance")).id });
const [{ n: suppliers }] = (await client.query<{ n: number }>("select count(*)::int n from suppliers")).rows;
ok(suppliers === 1 && again.id !== bill.id, "same supplier name (any letter case) is one supplier");

// ---- Stock: buy, use, lose.
const [film] = await db.insert(schema.inventoryItems).values({ nameEn: "Film", nameAr: "فيلم", unit: "roll" }).returning();
await moveStock(db, { itemId: film.id, deltaMilli: 10000, reason: "restock", purchaseTotalFils: 1000000, accountId: bank.id });
b = await bal();
ok(b["1300"] === 1000000, "stock bought for 1,000.000 is an asset, not a cost");
await moveStock(db, { itemId: film.id, deltaMilli: -2000, reason: "job" });
await moveStock(db, { itemId: film.id, deltaMilli: -1000, reason: "adjustment", adjustReason: "wastage" });
b = await bal();
ok(b["5000"] === 200000 && b["5100"] === 100000 && b["1300"] === 700000, "2 rolls used = 200.000 materials; 1 wasted = 100.000 stock loss; 700.000 left");
// Bought on a bill.
const inv = await acct("1300");
const stockBill = await createBill(db, { supplier: "Film Co", date: TODAY, dueDate: TODAY, description: "Stock: Film", amountFils: 500000, accountId: inv.id });
await moveStock(db, { itemId: film.id, deltaMilli: 5000, reason: "restock", purchaseTotalFils: 500000, billId: stockBill.id });
b = await bal();
ok(b["1300"] === 1200000 && b["2000"] === -701000, "stock bought on a bill: in stock once, owed to the supplier");
// Used before any cost was known, priced later.
const [glue] = await db.insert(schema.inventoryItems).values({ nameEn: "Glue", nameAr: "غراء", unit: "piece" }).returning();
await moveStock(db, { itemId: glue.id, deltaMilli: 4000, reason: "restock" });
await moveStock(db, { itemId: glue.id, deltaMilli: -1000, reason: "job" });
b = await bal();
ok(b["5000"] === 200000, "material with no cost is not counted yet");
await db.update(schema.inventoryItems).set({ unitCostFils: 5000 }).where(eq(schema.inventoryItems.id, glue.id));
const costed = await costUncosted(db, glue.id);
b = await bal();
ok(costed === 1 && b["5000"] === 205000, "once the item has a cost, its earlier use is counted (5.000)");

// ---- Stock paid through an expense: the money is counted once, with the expense.
await client.exec("insert into expense_categories (code,name_en,name_ar,kind,sort_order,account_id) values ('inventory_purchases','Inventory purchases','مشتريات مخزون','inventory',95,(select id from gl_accounts where system_key='inventory'))");
const stockCat = await cat("inventory_purchases");
const [order] = await db.insert(schema.expenses).values({ date: TODAY, categoryId: stockCat.id, description: "Film order", amountFils: 600000, method: "transfer", accountId: bank.id }).returning();
await syncLedger(db, "expense", order.id);
const bankBefore = (await bal())["1010"];
const [tint] = await db.insert(schema.inventoryItems).values({ nameEn: "Tint", nameAr: "تظليل", unit: "sqm" }).returning();
await moveStock(db, { itemId: tint.id, deltaMilli: 60000, reason: "restock", purchaseTotalFils: 600000, expenseId: order.id, paidWith: "transfer" });
b = await bal();
const [linkedRow] = await db.select().from(schema.inventoryMovements).where(eq(schema.inventoryMovements.expenseId, order.id));
ok(b["1010"] === bankBefore && b["1300"] === 1195000 + 600000 && linkedRow.paidWith === null, "stock linked to an expense: in stock once, bank charged once, no payment method on the receipt");
ok((await profitAndLoss(db, TODAY, TODAY)).expenses.every((a) => a.code !== "1300"), "a stock-purchase expense is not a cost on the profit report");
await moveStock(db, { itemId: tint.id, deltaMilli: -10000, reason: "job" });
b = await bal();
ok(b["5000"] === 305000, "it becomes a cost only when used on a job (10 of 60 sqm = 100.000)");
const cfStock = await cashFlow(db, TODAY, TODAY);
const bought = cfStock.operating.find((x) => x.label === "purchases")?.amount;
const usedUp = cfStock.operating.find((x) => x.label === "used")?.amount;
ok(bought === -(1000000 + 500000 + 600000) && usedUp === 200000 + 100000 + 5000 + 100000 && cfStock.ties, `cash flow shows purchases (${bought! / 1000}) and stock used (${usedUp! / 1000}) separately and still ties`);

// ---- Month-by-month postings.
const start = `${monthsBack(2)}-01`;
const [lease] = await db.insert(schema.recurringCosts).values({ name: "Shop rent", categoryId: rent.id, startDate: start, dueDay: 1 }).returning();
await db.insert(schema.recurringCostRates).values({ contractId: lease.id, effectiveFrom: start, monthlyFils: 500000 });
const [paidRent] = await db.insert(schema.expenses).values({ date: start, categoryId: rent.id, description: "Rent paid", amountFils: 500000, method: "transfer", accountId: bank.id, contractId: lease.id }).returning();
await syncLedger(db, "expense", paidRent.id);
const [policy] = await db.insert(schema.expenses).values({ date: `${MONTH}-01`, categoryId: insurance.id, description: "Insurance for a year", amountFils: 1200000, method: "transfer", accountId: bank.id, periodFrom: `${MONTH}-01`, periodTo: `${YEAR + 1}-${String(+MONTH.slice(5) === 1 ? 12 : +MONTH.slice(5) - 1).padStart(2, "0")}-28` }).returning();
await syncLedger(db, "expense", policy.id);
const [machine] = await db.insert(schema.expenses).values({ date: start, categoryId: equipment.id, description: "Polisher", amountFils: 1200000, method: "transfer", accountId: bank.id }).returning();
await syncLedger(db, "expense", machine.id);
const before = await bal();
const changed = await syncSchedules(db, TODAY);
b = await bal();
ok(changed > 0 && b["6100"] - before["6100"] === 1500000 && b["2100"] === -1000000, "rent: 3 months charged (1,500.000), 1 paid, 1,000.000 still owed");
ok(b["1400"] > 1000000 && b["1400"] < 1200000 && b["6180"] > 0 && b["1400"] + b["6180"] === 1200000, `insurance: this month's share is a cost (${b["6180"] / 1000}), the rest is paid in advance (${b["1400"] / 1000})`);
ok(b["1500"] === 1200000 && b["1590"] === -300000 && b["6900"] === 300000, "equipment 1,200.000 over 12 months: 3 months = 300.000 depreciation");
ok((await syncSchedules(db, TODAY)) === 0, "running the monthly postings again changes nothing");
const plan = depreciationPlan(1000, 3, "2026-11-15");
ok(plan.length === 3 && plan.reduce((n, p) => n + p.amountFils, 0) === 1000 && plan[2].month === "2027-01", "depreciation plan adds up exactly and crosses the year end");
// Dispose of the machine today.
const [asset] = await db.select().from(schema.fixedAssets).where(eq(schema.fixedAssets.expenseId, machine.id));
await db.update(schema.fixedAssets).set({ disposedOn: TODAY }).where(eq(schema.fixedAssets.id, asset.id));
await syncSchedules(db, TODAY);
await syncLedger(db, "disposal", asset.id);
b = await bal();
ok(b["1500"] === 0 && (b["1590"] ?? 0) === 0 && b["6900"] === 1200000, "disposed asset leaves the books; the rest of its value is written off");
await db.update(schema.fixedAssets).set({ disposedOn: null }).where(eq(schema.fixedAssets.id, asset.id));
await syncSchedules(db, TODAY);
await syncLedger(db, "disposal", asset.id);
b = await bal();
ok(b["1500"] === 1200000 && b["1590"] === -300000 && b["6900"] === 300000, "undoing the disposal puts it back");

// ---- Payroll.
const [emp] = await db.insert(schema.employees).values({ fullName: "Worker", nationality: "IN", jobTitle: "Tech", hireDate: `${YEAR - 1}-01-01`, basicSalaryFils: 300000 }).returning();
const [run] = await db.insert(schema.payrollRuns).values({ year: +monthsBack(1).slice(0, 4), month: +monthsBack(1).slice(5), status: "approved", approvedAt: new Date(), eosLiabilityFils: 150000 }).returning();
await db.insert(schema.payslips).values({ runId: run.id, employeeId: emp.id, employeeName: "Worker", jobTitle: "Tech", isKuwaiti: false, daysEmployed: 30, daysInMonth: 30, basicFils: 300000, housingFils: 0, transportFils: 0, otherAllowanceFils: 0, grossFils: 300000, deductionsFils: 20000, netFils: 280000, pifssEmployeeFils: 20000, pifssEmployerFils: 35000 });
for (const k of ["payroll", "payroll_payment", "eos"] as const) await syncLedger(db, k, run.id);
b = await bal();
ok(b["6000"] === 300000 && b["6010"] === 35000 && b["2200"] === -280000 && b["2210"] === -55000, "approved payroll: salaries and PIFSS are costs, net pay and PIFSS are owed");
ok(b["6020"] === 150000 && b["2300"] === -150000, "end-of-service provision built up");
await db.update(schema.payrollRuns).set({ status: "paid", paidAt: new Date(), paidAccountId: bank.id }).where(eq(schema.payrollRuns.id, run.id));
for (const k of ["payroll", "payroll_payment", "eos"] as const) await syncLedger(db, k, run.id);
b = await bal();
ok((b["2200"] ?? 0) === 0 && b["6000"] === 300000, "paying salaries clears what was owed without counting the cost twice");

// ---- Everything still balances, and a full re-check finds nothing to fix.
let tb = await trialBalance(db, "2999-12-31");
ok(tb.balanced && tb.equationHolds, "trial balance balances; assets = liabilities + equity");
const check = await syncAll(db);
ok(check.corrected === 0, `full re-check corrects nothing (${check.checked} records checked)`);

// ---- Statements agree with each other.
const bs = await balanceSheet(db, "2999-12-31");
ok(bs.balanced, "balance sheet balances");
const pl = await profitAndLoss(db, `${YEAR}-01-01`, "2999-12-31");
const cf = await cashFlow(db, `${YEAR}-01-01`, "2999-12-31");
ok(cf.ties && cf.profit === pl.net, "cash flow starts from the same profit and explains the change in money exactly");
ok(cf.closing === (await bal())["1010"], "cash-flow closing figure is the bank balance");

// ---- Year end.
const lastPl = await profitAndLoss(db, `${YEAR - 1}-01-01`, `${YEAR - 1}-12-31`);
const closed = await closeYear(db, YEAR - 1);
b = await bal();
ok(closed.ok && closed.profitFils === 500000 && lastPl.net === 500000 && b["3900"] === -500000, "closing last year moves its 500.000 profit to retained earnings");
ok((await profitAndLoss(db, `${YEAR - 1}-01-01`, `${YEAR - 1}-12-31`)).net === 500000, "last year's profit report is unchanged by the closing");
ok(!(await closeYear(db, YEAR - 1)).ok, "a year cannot be closed twice");
const [closing] = await db.select().from(schema.yearClosings);
await allocateProfit(db, closing.id);
b = await bal();
ok(b["3110"] === -300000 && b["3120"] === -200000 && (b["3900"] ?? 0) === 0, "profit shared 60/40 to the partners' current accounts");
ok((await balanceSheet(db, "2999-12-31")).balanced, "balance sheet still balances after closing and sharing");

// ---- Closed period.
let refused = false;
try {
  await postEntry(db, { date: `${YEAR - 1}-12-31`, memo: "late", lines: [{ accountId: bank.id, debit: 1 }, { accountId: sales.id, credit: 1 }] });
} catch {
  refused = true;
}
ok(refused, "the database refuses an entry dated in the closed year");
const [old] = await db.insert(schema.expenses).values({ date: `${YEAR - 1}-12-01`, categoryId: rent.id, description: "Found late", amountFils: 7000, method: "transfer", accountId: bank.id }).returning();
await syncLedger(db, "expense", old.id);
const [posted] = (await client.query<{ date: string }>(`select date::text from journal_entries where source_type='expense' and source_id='${old.id}'`)).rows;
ok(posted.date === `${YEAR}-01-01`, "a late record for a closed year is posted on the first open day");
ok(!(await syncLedger(db, "expense", old.id)), "and is not posted again on the next check");

await reopenYear(db, closing.id);
b = await bal();
ok((b["3110"] ?? 0) === 0 && (b["3900"] ?? 0) === 0, "reopening the year undoes the closing and the sharing");
tb = await trialBalance(db, "2999-12-31");
ok(tb.balanced && tb.equationHolds, "trial balance still balances at the end");

console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll accounting checks passed");
process.exit(failed ? 1 : 0);

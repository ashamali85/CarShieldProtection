import "server-only";
import { sql } from "drizzle-orm";
import type { Db } from "@/db";
import type { Dictionary, Locale } from "@/i18n";
import { accountBalances, naturalBalance, type AccountBalance } from "@/lib/ledger";
import { addDaysIso } from "@/lib/hr";
import type { Line } from "@/components/finance/statement";

/**
 * The financial statements, read from the ledger and nothing else. Year-end closing entries only
 * move a year's profit into retained earnings, so the profit and cash-flow statements leave them out.
 */

const NOT_ACTIVITY = ["closing", "allocation"];
const name = (a: { nameEn: string; nameAr: string }, lang: Locale) => (lang === "ar" ? a.nameAr : a.nameEn);
const isCash = (a: AccountBalance) => a.type === "asset" && a.moneyKind != null;

export type ProfitFigures = { revenue: AccountBalance[]; cogs: AccountBalance[]; expenses: AccountBalance[]; totalRevenue: number; totalCogs: number; totalExpenses: number; gross: number; net: number };

/** Profit and loss for entries dated in the range: income, cost of materials, running costs. */
export async function profitAndLoss(db: Db, from: string, to: string): Promise<ProfitFigures> {
  const all = (await accountBalances(db, { from, to, exclude: ["closing"] })).filter((a) => a.balance !== 0);
  const revenue = all.filter((a) => a.type === "revenue");
  const cogs = all.filter((a) => a.type === "expense" && a.code.startsWith("5"));
  const expenses = all.filter((a) => a.type === "expense" && !a.code.startsWith("5"));
  const totalRevenue = revenue.reduce((n, a) => n - a.balance, 0);
  const totalCogs = cogs.reduce((n, a) => n + a.balance, 0);
  const totalExpenses = expenses.reduce((n, a) => n + a.balance, 0);
  return { revenue, cogs, expenses, totalRevenue, totalCogs, totalExpenses, gross: totalRevenue - totalCogs, net: totalRevenue - totalCogs - totalExpenses };
}

/** Lines of two periods side by side, matched by account. */
function pair(cur: AccountBalance[], prev: AccountBalance[], lang: Locale, value: (a: AccountBalance) => number, extra: Partial<Line> = {}): Line[] {
  const before = new Map(prev.map((a) => [a.id, a]));
  const lines: (Line & { code: string })[] = cur.map((a) => ({ code: a.code, label: name(a, lang), value: value(a), previous: before.has(a.id) ? value(before.get(a.id)!) : 0, level: 1, ...extra }));
  const seen = new Set(cur.map((a) => a.id));
  for (const a of prev) if (!seen.has(a.id)) lines.push({ code: a.code, label: name(a, lang), value: 0, previous: value(a), level: 1, ...extra });
  return lines.sort((x, y) => x.code.localeCompare(y.code)).map((l) => ({ ...l, code: undefined }));
}

export function profitLines(cur: ProfitFigures, prev: ProfitFigures, t: Dictionary, lang: Locale): Line[] {
  const P = t.finance.pnl;
  return [
    { label: P.revenue, value: 0, kind: "section" },
    ...pair(cur.revenue, prev.revenue, lang, (a) => -a.balance),
    { label: P.netRevenue, value: cur.totalRevenue, previous: prev.totalRevenue, kind: "total" },
    { label: P.cogs, value: 0, kind: "section" },
    ...pair(cur.cogs, prev.cogs, lang, (a) => a.balance, { negative: true, costLike: true }),
    { label: P.grossProfit, value: cur.gross, previous: prev.gross, kind: "total" },
    { label: P.opex, value: 0, kind: "section" },
    ...pair(cur.expenses, prev.expenses, lang, (a) => a.balance, { negative: true, costLike: true }),
    { label: P.totalOpex, value: cur.totalExpenses, previous: prev.totalExpenses, kind: "total", negative: true, costLike: true },
    { label: cur.net < 0 ? P.netLoss : P.netProfit, value: cur.net, previous: prev.net, kind: "grand" },
  ];
}

export type BalanceSheet = { assets: AccountBalance[]; liabilities: AccountBalance[]; equity: AccountBalance[]; totalAssets: number; totalLiabilities: number; openProfit: number; totalEquity: number; balanced: boolean };

/** What the business owns and owes as at a date. Profit not yet closed into retained earnings is part of equity. */
export async function balanceSheet(db: Db, asAt: string): Promise<BalanceSheet> {
  const all = await accountBalances(db, { to: asAt });
  const nz = all.filter((a) => a.balance !== 0);
  const assets = nz.filter((a) => a.type === "asset");
  const liabilities = nz.filter((a) => a.type === "liability");
  const equity = nz.filter((a) => a.type === "equity");
  const totalAssets = assets.reduce((n, a) => n + a.balance, 0);
  const totalLiabilities = liabilities.reduce((n, a) => n - a.balance, 0);
  const openProfit = all.filter((a) => a.type === "revenue" || a.type === "expense").reduce((n, a) => n - a.balance, 0);
  const totalEquity = equity.reduce((n, a) => n - a.balance, 0) + openProfit;
  return { assets, liabilities, equity, totalAssets, totalLiabilities, openProfit, totalEquity, balanced: totalAssets === totalLiabilities + totalEquity };
}

export function balanceSheetLines(cur: BalanceSheet, prev: BalanceSheet, t: Dictionary, lang: Locale): Line[] {
  const R = t.finance.reports;
  return [
    { label: R.assets, value: 0, kind: "section" },
    ...pair(cur.assets, prev.assets, lang, (a) => a.balance),
    { label: R.totalAssets, value: cur.totalAssets, previous: prev.totalAssets, kind: "grand" },
    { label: R.liabilities, value: 0, kind: "section" },
    ...pair(cur.liabilities, prev.liabilities, lang, (a) => naturalBalance("liability", a.balance), { costLike: true }),
    { label: R.totalLiabilities, value: cur.totalLiabilities, previous: prev.totalLiabilities, kind: "total", costLike: true },
    { label: R.equity, value: 0, kind: "section" },
    ...pair(cur.equity, prev.equity, lang, (a) => naturalBalance("equity", a.balance)),
    { label: R.openProfit, value: cur.openProfit, previous: prev.openProfit, level: 1 },
    { label: R.totalEquity, value: cur.totalEquity, previous: prev.totalEquity, kind: "total" },
    { label: R.totalLiabilitiesEquity, value: cur.totalLiabilities + cur.totalEquity, previous: prev.totalLiabilities + prev.totalEquity, kind: "grand" },
  ];
}

export type CashFlow = {
  profit: number;
  operating: { account: AccountBalance; amount: number; label?: "purchases" | "used" }[];
  investing: { account: AccountBalance; amount: number }[];
  financing: { account: AccountBalance; amount: number }[];
  totalOperating: number;
  totalInvesting: number;
  totalFinancing: number;
  change: number;
  opening: number;
  closing: number;
  /** True when profit plus the changes explains the movement in the money accounts exactly. */
  ties: boolean;
};

/**
 * Cash flow, indirect method: start from profit, then add back everything that changed without
 * money moving (or moved money without touching profit) — one line per balance-sheet account.
 */
export async function cashFlow(db: Db, from: string, to: string): Promise<CashFlow> {
  const [moved, before] = await Promise.all([accountBalances(db, { from, to, exclude: NOT_ACTIVITY }), accountBalances(db, { to: addDaysIso(from, -1) })]);
  const profit = moved.filter((a) => a.type === "revenue" || a.type === "expense").reduce((n, a) => n - a.balance, 0);
  const others = moved.filter((a) => a.balance !== 0 && !isCash(a) && a.type !== "revenue" && a.type !== "expense").map((account) => ({ account, amount: -account.balance }));
  // Buying equipment and paying deposits is investing; partners and lenders are financing; the rest is day-to-day.
  const investing = others.filter((x) => x.account.type === "asset" && ((x.account.code >= "1500" && x.account.code <= "1589") || x.account.systemKey === "deposits"));
  const financing = others.filter((x) => x.account.type === "equity" || x.account.systemKey === "loans");
  const operating: CashFlow["operating"] = others.filter((x) => !investing.includes(x) && !financing.includes(x));
  // Stock is shown as what was bought and, separately, what was used up (a cost with no money moving).
  const stockAt = operating.findIndex((x) => x.account.systemKey === "inventory");
  const stockAccount = stockAt >= 0 ? operating[stockAt].account : moved.find((a) => a.systemKey === "inventory");
  if (stockAccount) {
    const res = await db.execute(sql`
      select coalesce(sum(l.credit_fils - l.debit_fils), 0) as used
      from journal_lines l
      join journal_entries e on e.id = l.entry_id
      join inventory_movements m on m.id = e.source_id
      where l.account_id = ${stockAccount.id}::uuid and e.source_type = 'stock' and m.reason <> 'restock'
        and e.date >= ${from}::date and e.date <= ${to}::date`);
    const rows = ((res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[])) as { used: string }[];
    const used = Number(rows[0]?.used ?? 0);
    const bought = -stockAccount.balance - used;
    const split: CashFlow["operating"] = [];
    if (bought !== 0) split.push({ account: { ...stockAccount, id: `${stockAccount.id}:purchases` }, amount: bought, label: "purchases" });
    if (used !== 0) split.push({ account: { ...stockAccount, id: `${stockAccount.id}:used`, code: `${stockAccount.code}b` }, amount: used, label: "used" });
    if (stockAt >= 0) operating.splice(stockAt, 1, ...split);
    else operating.push(...split);
  }
  const sum = (xs: { amount: number }[]) => xs.reduce((n, x) => n + x.amount, 0);
  const totalOperating = profit + sum(operating);
  const totalInvesting = sum(investing);
  const totalFinancing = sum(financing);
  const opening = before.filter(isCash).reduce((n, a) => n + a.balance, 0);
  const actual = moved.filter(isCash).reduce((n, a) => n + a.balance, 0);
  const change = totalOperating + totalInvesting + totalFinancing;
  return { profit, operating, investing, financing, totalOperating, totalInvesting, totalFinancing, change, opening, closing: opening + actual, ties: change === actual };
}

export function cashFlowLines(cur: CashFlow, prev: CashFlow, t: Dictionary, lang: Locale): Line[] {
  const R = t.finance.reports;
  const rows = (a: CashFlow["operating"], b: CashFlow["operating"]): Line[] => {
    const before = new Map(b.map((x) => [x.account.id, x.amount]));
    const label = (x: CashFlow["operating"][number]) => (x.label ? t.finance.stock[x.label] : name(x.account, lang));
    const out = a.map((x) => ({ code: x.account.code, label: label(x), value: x.amount, previous: before.get(x.account.id) ?? 0, level: 1 as const }));
    const seen = new Set(a.map((x) => x.account.id));
    for (const x of b) if (!seen.has(x.account.id)) out.push({ code: x.account.code, label: label(x), value: 0, previous: x.amount, level: 1 as const });
    return out.sort((x, y) => x.code.localeCompare(y.code)).map((l) => ({ ...l, code: undefined }));
  };
  return [
    { label: R.operating, value: 0, kind: "section" },
    { label: R.profit, value: cur.profit, previous: prev.profit, level: 1 },
    ...rows(cur.operating, prev.operating),
    { label: R.totalOperating, value: cur.totalOperating, previous: prev.totalOperating, kind: "total" },
    { label: R.investing, value: 0, kind: "section" },
    ...rows(cur.investing, prev.investing),
    { label: R.totalInvesting, value: cur.totalInvesting, previous: prev.totalInvesting, kind: "total" },
    { label: R.financing, value: 0, kind: "section" },
    ...rows(cur.financing, prev.financing),
    { label: R.totalFinancing, value: cur.totalFinancing, previous: prev.totalFinancing, kind: "total" },
    { label: R.cashChange, value: cur.change, previous: prev.change, kind: "grand" },
    { label: R.cashStart, value: cur.opening, previous: prev.opening },
    { label: R.cashEnd, value: cur.closing, previous: prev.closing, kind: "total" },
  ];
}

export type MonthProfit = { key: string; revenue: number; cogs: number; expenses: number; net: number };

/** Sales, materials, running costs and profit for each month of a year, in one query. */
export async function profitByMonth(db: Db, year: number): Promise<MonthProfit[]> {
  const res = await db.execute(sql`
    select to_char(e.date, 'YYYY-MM') as key,
           coalesce(sum(case when a.type = 'revenue' then l.credit_fils - l.debit_fils else 0 end), 0) as revenue,
           coalesce(sum(case when a.type = 'expense' and a.code like '5%' then l.debit_fils - l.credit_fils else 0 end), 0) as cogs,
           coalesce(sum(case when a.type = 'expense' and a.code not like '5%' then l.debit_fils - l.credit_fils else 0 end), 0) as expenses
    from journal_lines l
    join journal_entries e on e.id = l.entry_id
    join gl_accounts a on a.id = l.account_id
    where e.date >= ${`${year}-01-01`}::date and e.date <= ${`${year}-12-31`}::date and e.source_type <> 'closing' and a.type in ('revenue', 'expense')
    group by 1`);
  const rows = ((res as unknown as { rows?: unknown[] }).rows ?? (res as unknown as unknown[])) as { key: string; revenue: string; cogs: string; expenses: string }[];
  const by = new Map(rows.map((r) => [r.key, r]));
  return Array.from({ length: 12 }, (_, i) => {
    const key = `${year}-${String(i + 1).padStart(2, "0")}`;
    const r = by.get(key);
    const revenue = Number(r?.revenue ?? 0);
    const cogs = Number(r?.cogs ?? 0);
    const expenses = Number(r?.expenses ?? 0);
    return { key, revenue, cogs, expenses, net: revenue - cogs - expenses };
  });
}

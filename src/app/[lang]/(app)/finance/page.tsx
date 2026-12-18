import { Suspense } from "react";
import Link from "next/link";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { addDaysIso } from "@/lib/hr";
import { parsePeriod, periodQuery, previousPeriod } from "@/lib/period";
import { periodLabels, periodTitle, pickerYears } from "@/lib/finance-ui";
import { pct } from "@/lib/finance-lines";
import { accountBalances, naturalBalance } from "@/lib/ledger";
import { ensureSchedules } from "@/lib/schedules";
import { profitAndLoss, profitByMonth } from "@/lib/statements";
import { PageHeader, PageSkeleton } from "@/components/ui";
import { PeriodPicker } from "@/components/finance/period-picker";
import { MonthChart, ShareBars } from "@/components/finance/month-chart";
import { monthLabel } from "@/components/hr/ui";

export default function FinanceDashboardPage(props: PageProps<"/[lang]/finance">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Dashboard {...props} />
    </Suspense>
  );
}

function Kpi({ label, value, change, good, hint, tone, href }: { label: string; value: string; change?: string; good?: boolean | null; hint?: string; tone?: "neg"; href?: string }) {
  return (
    <div className="card p-4 sm:p-5">
      <p className="text-sm text-muted">{href ? <Link href={href} className="link">{label}</Link> : label}</p>
      <p className={`num mt-1 text-2xl leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] whitespace-normal ${tone === "neg" ? "text-red-700" : "text-ink"}`}>{value}</p>
      {change && <p className={`num mt-1 text-xs ${good == null ? "text-muted" : good ? "text-emerald-700" : "text-red-700"}`}>{change}</p>}
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** Everything here is read from the ledger, so it agrees with the reports. */
async function Dashboard({ params, searchParams }: PageProps<"/[lang]/finance">) {
  const { lang, t } = await pageContext(params, { perm: "finance.view" });
  const D = t.finance.dash;
  const today = todayKuwait();
  const period = parsePeriod(await searchParams, today);
  const prevRange = previousPeriod(period);
  const db = await getDb();
  await ensureSchedules(db, today);
  const paidOnBills = db
    .select({ billId: schema.billPayments.billId, amount: sql<string>`sum(${schema.billPayments.amountFils})`.as("amount") })
    .from(schema.billPayments)
    .groupBy(schema.billPayments.billId)
    .as("paid_on_bills");
  const [balances, cur, prev, months, years, partners, bills] = await Promise.all([
    accountBalances(db, { to: today }),
    profitAndLoss(db, period.from, period.to),
    profitAndLoss(db, prevRange.from, prevRange.to),
    profitByMonth(db, period.year),
    pickerYears(db, +today.slice(0, 4)),
    db.select().from(schema.partners).orderBy(schema.partners.createdAt, schema.partners.id),
    db
      .select({ id: schema.bills.id, code: schema.bills.code, due: schema.bills.dueDate, amount: schema.bills.amountFils, paid: paidOnBills.amount, supplier: schema.suppliers.name })
      .from(schema.bills)
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.bills.supplierId))
      .leftJoin(paidOnBills, eq(paidOnBills.billId, schema.bills.id)),
  ]);
  const money = (f: number) => formatMoney(Math.round(f), lang);
  const signed = (f: number) => (f < 0 ? `−${money(-f)}` : money(f));
  const name = (a: { nameEn: string; nameAr: string }) => (lang === "ar" ? a.nameAr : a.nameEn);
  const sys = (key: string) => balances.find((a) => a.systemKey === key)?.balance ?? 0;
  const byId = new Map(balances.map((a) => [a.id, a]));
  const moneyAccounts = balances.filter((a) => a.type === "asset" && a.moneyKind != null && (a.active || a.balance !== 0));
  const cash = moneyAccounts.reduce((n, a) => n + a.balance, 0);
  const openBills = bills.map((b) => ({ ...b, balance: b.amount - Number(b.paid ?? 0) })).filter((b) => b.balance > 0);
  const weekEnd = addDaysIso(today, 7);
  const dueSoon = openBills.filter((b) => b.due <= weekEnd).sort((a, b) => a.due.localeCompare(b.due));
  const overdue = openBills.filter((b) => b.due < today).reduce((n, b) => n + b.balance, 0);
  const change = (now: number, before: number, costLike = false) => {
    if (now === before) return { change: undefined, good: null };
    const d = now - before;
    return { change: `${d > 0 ? "▲" : "▼"} ${money(Math.abs(d))} ${D.vsPrevious}`, good: costLike ? d < 0 : d > 0 };
  };
  const q = periodQuery(period);
  const base = `/${lang}/finance`;
  const short = (key: string) => new Intl.DateTimeFormat(lang === "ar" ? "ar-KW-u-nu-latn" : "en-GB", { month: "short", timeZone: "UTC" }).format(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, 1));
  const year = months.reduce((n, m) => ({ revenue: n.revenue + m.revenue, cogs: n.cogs + m.cogs, expenses: n.expenses + m.expenses, net: n.net + m.net }), { revenue: 0, cogs: 0, expenses: 0, net: 0 });

  return (
    <>
      <PageHeader title={t.finance.title} subtitle={t.finance.reports.subtitle} />
      <h2 className="section-title mb-3">
        {D.today} · <span className="num">{formatDate(today, lang)}</span>
      </h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={D.cash} value={signed(cash)} tone={cash < 0 ? "neg" : undefined} href={`${base}/bank`} />
        <Kpi label={D.owedToUs} value={money(sys("receivable"))} href={`${base}/receivables`} />
        <Kpi
          label={D.weOwe}
          value={money(-sys("payable"))}
          href={`${base}/bills`}
          hint={overdue > 0 ? D.overdue.replace("{amount}", money(overdue)) : D.dueWeek.replace("{amount}", money(dueSoon.reduce((n, b) => n + b.balance, 0)))}
          tone={overdue > 0 ? "neg" : undefined}
        />
        <Kpi label={D.stock} value={money(sys("inventory"))} href={`${base}/stock`} />
      </div>

      <div className="mt-4 grid gap-6 lg:grid-cols-3">
        <section className="card min-w-0">
          <h3 className="section-title border-b border-line px-4 py-3.5 sm:px-6">{D.accounts}</h3>
          <ul className="divide-y divide-line">
            {moneyAccounts.map((a) => (
              <li key={a.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm sm:px-6">
                <Link href={`${base}/ledger?account=${a.id}`} className="link">
                  {name(a)}
                </Link>
                <span className={`num font-medium whitespace-nowrap ${a.balance < 0 ? "text-red-700" : ""}`}>{signed(a.balance)}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="card min-w-0">
          <h3 className="section-title border-b border-line px-4 py-3.5 sm:px-6">{D.billsDue}</h3>
          {dueSoon.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted sm:px-6">{D.noBills}</p>
          ) : (
            <ul className="divide-y divide-line">
              {dueSoon.slice(0, 8).map((b) => (
                <li key={b.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm sm:px-6">
                  <Link href={`${base}/bills/${b.id}`} className="link auto-dir min-w-0 truncate">
                    {b.supplier}
                  </Link>
                  <span className={`num whitespace-nowrap ${b.due < today ? "text-red-700" : "text-muted"}`}>{formatDate(b.due, lang)}</span>
                  <span className="num font-medium whitespace-nowrap">{money(b.balance)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card min-w-0">
          <h3 className="section-title border-b border-line px-4 py-3.5 sm:px-6">{D.partners}</h3>
          {partners.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted sm:px-6">{t.finance.assets.none}</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th />
                    <th className="text-end">{D.capital}</th>
                    <th className="text-end">{D.current}</th>
                  </tr>
                </thead>
                <tbody>
                  {partners.map((p) => (
                    <tr key={p.id}>
                      <td className="auto-dir">
                        <Link href={`${base}/partners`} className="link">
                          {lang === "ar" ? p.nameAr : p.name}
                        </Link>
                      </td>
                      <td className="num text-end whitespace-nowrap">{signed(naturalBalance("equity", byId.get(p.capitalAccountId)?.balance ?? 0))}</td>
                      <td className="num text-end whitespace-nowrap">{signed(naturalBalance("equity", byId.get(p.currentAccountId)?.balance ?? 0))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <h2 className="section-title mt-8 mb-3">
        {D.period} · {periodTitle(period, lang)}
      </h2>
      <PeriodPicker lang={lang} {...period} years={years} labels={periodLabels(t)} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={D.revenue} value={money(cur.totalRevenue)} {...change(cur.totalRevenue, prev.totalRevenue)} />
        <Kpi label={D.gross} value={signed(cur.gross)} {...change(cur.gross, prev.gross)} hint={`${t.finance.pnl.grossMargin}: ${pct(cur.gross, cur.totalRevenue)}`} />
        <Kpi label={D.costs} value={money(cur.totalExpenses)} {...change(cur.totalExpenses, prev.totalExpenses, true)} />
        <Kpi label={cur.net < 0 ? D.netLoss : D.net} value={signed(cur.net)} tone={cur.net < 0 ? "neg" : undefined} {...change(cur.net, prev.net)} hint={`${t.finance.pnl.netMargin}: ${pct(cur.net, cur.totalRevenue)}`} />
      </div>
      <p className="mt-2 flex flex-wrap justify-end gap-4 text-sm">
        <Link href={`${base}/pnl${q}`} className="link">
          {t.finance.tabs.pnl} →
        </Link>
        <Link href={`${base}/balance-sheet${q}`} className="link">
          {t.finance.tabs.balanceSheet} →
        </Link>
        <Link href={`${base}/cashflow${q}`} className="link">
          {t.finance.tabs.cashflow} →
        </Link>
      </p>

      <div className="mt-4 grid gap-6 lg:grid-cols-3">
        <section className="card card-pad min-w-0 lg:col-span-2">
          <h2 className="section-title mb-4">
            {D.byMonth} · {period.year}
          </h2>
          <MonthChart data={months.map((m) => ({ label: short(m.key), revenue: m.revenue, costs: m.cogs + m.expenses, profit: m.net }))} labels={{ revenue: D.revenue, costs: `${t.finance.pnl.cogs} + ${D.costs}`, profit: D.net }} />
        </section>
        <section className="card card-pad min-w-0">
          <h2 className="section-title mb-4">{D.costMix}</h2>
          <ShareBars items={[...cur.cogs, ...cur.expenses].map((a) => ({ label: name(a), value: a.balance }))} money={money} empty={D.noData} />
        </section>
      </div>

      <section className="card mt-6">
        <h2 className="section-title border-b border-line px-4 py-3.5 sm:px-6">
          {D.byMonth} · {period.year}
        </h2>
        <div className="table-wrap">
          <table className="table min-w-[40rem]">
            <thead>
              <tr>
                <th>{t.hr.payroll.period}</th>
                <th className="text-end">{D.revenue}</th>
                <th className="text-end">{D.gross}</th>
                <th className="text-end">{D.costs}</th>
                <th className="text-end">{D.net}</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.key}>
                  <td>
                    <Link href={`${base}?p=month&y=${m.key.slice(0, 4)}&m=${+m.key.slice(5, 7)}`} className="link">
                      {monthLabel(+m.key.slice(0, 4), +m.key.slice(5, 7), lang)}
                    </Link>
                  </td>
                  <td className="num text-end">{money(m.revenue)}</td>
                  <td className="num text-end">{signed(m.revenue - m.cogs)}</td>
                  <td className="num text-end">{money(m.expenses)}</td>
                  <td className={`num text-end font-medium ${m.net < 0 ? "text-red-700" : ""}`}>{signed(m.net)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td className="px-4 py-3">{t.common.total}</td>
                <td className="num px-4 py-3 text-end">{money(year.revenue)}</td>
                <td className="num px-4 py-3 text-end">{signed(year.revenue - year.cogs)}</td>
                <td className="num px-4 py-3 text-end">{money(year.expenses)}</td>
                <td className={`num px-4 py-3 text-end ${year.net < 0 ? "text-red-700" : ""}`}>{signed(year.net)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </>
  );
}

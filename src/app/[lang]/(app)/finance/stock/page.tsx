import { Suspense } from "react";
import Link from "next/link";
import { and, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatMoney, formatQty } from "@/i18n";
import { pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { parsePeriod } from "@/lib/period";
import { periodLabels, periodTitle, pickerYears } from "@/lib/finance-ui";
import { accountBalances } from "@/lib/ledger";
import { EmptyState, PageHeader, PageSkeleton, Stat } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { PeriodPicker } from "@/components/finance/period-picker";

export default function Page(props: PageProps<"/[lang]/finance/stock">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StockValue {...props} />
    </Suspense>
  );
}

async function StockValue({ params, searchParams }: PageProps<"/[lang]/finance/stock">) {
  const { lang, t } = await pageContext(params, { perm: "finance.view" });
  const S = t.finance.stock;
  const today = todayKuwait();
  const period = parsePeriod(await searchParams, today);
  const db = await getDb();
  const [items, balances, years] = await Promise.all([
    db.select().from(schema.inventoryItems).where(isNull(schema.inventoryItems.deletedAt)).orderBy(schema.inventoryItems.nameEn),
    accountBalances(db, { to: today }),
    pickerYears(db, +today.slice(0, 4)),
  ]);
  const rows = items.filter((i) => i.onHandMilli !== 0).map((i) => {
    const cost = i.avgCostFils ?? i.unitCostFils;
    return { ...i, cost, value: cost == null ? null : Math.round((i.onHandMilli * cost) / 1000) };
  });
  const itemsTotal = rows.reduce((n, r) => n + (r.value ?? 0), 0);
  const books = balances.find((a) => a.systemKey === "inventory")?.balance ?? 0;
  const uncosted = rows.filter((r) => r.cost == null).length;
  const money = (f: number) => formatMoney(Math.round(f), lang);
  const signed = (f: number) => (f < 0 ? `−${money(-f)}` : money(f));

  // Gross margin per invoiced job in the period: sales less the materials the job used.
  const from = new Date(`${period.from}T00:00:00+03:00`);
  const to = new Date(`${period.to}T23:59:59.999+03:00`);
  const invoiced = await db
    .select({ id: schema.invoices.id, code: schema.invoices.code, total: schema.invoices.totalFils, jobId: schema.invoices.jobId, jobCode: schema.jobs.code, customer: schema.customers.name })
    .from(schema.invoices)
    .innerJoin(schema.jobs, eq(schema.jobs.id, schema.invoices.jobId))
    .innerJoin(schema.customers, eq(schema.customers.id, schema.jobs.customerId))
    .where(and(ne(schema.invoices.status, "void"), gte(schema.invoices.issuedAt, from), lte(schema.invoices.issuedAt, to)))
    .orderBy(schema.invoices.issuedAt);
  const used = invoiced.length
    ? await db
        .select({ jobId: schema.inventoryMovements.jobId, delta: schema.inventoryMovements.deltaMilli, cost: schema.inventoryMovements.unitCostFils })
        .from(schema.inventoryMovements)
        .where(and(inArray(schema.inventoryMovements.jobId, invoiced.map((i) => i.jobId)), inArray(schema.inventoryMovements.reason, ["job", "job_reversal"])))
    : [];
  const materials = new Map<string, number>();
  for (const m of used) if (m.jobId && m.cost != null) materials.set(m.jobId, (materials.get(m.jobId) ?? 0) + Math.round((-m.delta * m.cost) / 1000));
  const jobs = invoiced.map((i) => ({ ...i, materials: materials.get(i.jobId) ?? 0 }));
  const sales = jobs.reduce((n, j) => n + j.total, 0);
  const mat = jobs.reduce((n, j) => n + j.materials, 0);
  const pct = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : "—");

  return (
    <>
      <PageHeader title={S.valuationTitle} subtitle={S.valuationSubtitle} actions={<PrintButton label={t.common.print} />} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label={S.itemsTotal} value={money(itemsTotal)} />
        <Stat label={S.books} value={signed(books)} />
        <Stat label={S.difference} value={<span className={books !== itemsTotal ? "text-red-700" : ""}>{signed(books - itemsTotal)}</span>} />
      </div>
      {books !== itemsTotal && <p role="note" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{S.differenceHint}</p>}
      {uncosted > 0 && <p role="note" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{S.uncosted.replace("{n}", String(uncosted))}</p>}
      <section className="card mt-4">
        {rows.length === 0 ? (
          <EmptyState icon="jobs" message={t.finance.dash.noData} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[32rem]">
              <thead>
                <tr>
                  <th>{S.item}</th>
                  <th className="text-end">{S.onHand}</th>
                  <th className="text-end">{S.avgCost}</th>
                  <th className="text-end">{S.value}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/${lang}/inventory/${r.id}`} className="link auto-dir">
                        {lang === "ar" ? r.nameAr : r.nameEn}
                      </Link>
                    </td>
                    <td className="num text-end whitespace-nowrap">
                      {formatQty(r.onHandMilli, lang)} {t.inventory.units[r.unit]}
                    </td>
                    <td className="num text-end whitespace-nowrap">{r.cost == null ? <span className="text-amber-800">{S.noCost}</span> : money(r.cost)}</td>
                    <td className="num text-end font-medium whitespace-nowrap">{r.value == null ? "—" : money(r.value)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td className="px-4 py-3" colSpan={3}>
                    {S.itemsTotal}
                  </td>
                  <td className="num px-4 py-3 text-end whitespace-nowrap">{money(itemsTotal)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      <h2 className="section-title mt-8 mb-3">
        {S.margin} · {periodTitle(period, lang)}
      </h2>
      <PeriodPicker lang={lang} {...period} years={years} labels={periodLabels(t)} />
      <section className="card">
        {jobs.length === 0 ? (
          <EmptyState icon="jobs" message={S.noJobs} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[40rem]">
              <thead>
                <tr>
                  <th>{S.job}</th>
                  <th>{t.finance.reports.customer}</th>
                  <th className="text-end">{S.sales}</th>
                  <th className="text-end">{S.materials}</th>
                  <th className="text-end">{S.marginAmount}</th>
                  <th className="text-end">{S.marginPct}</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td>
                      <Link href={`/${lang}/jobs/${j.jobId}`} className="link num">
                        {j.jobCode}
                      </Link>
                    </td>
                    <td className="auto-dir">{j.customer}</td>
                    <td className="num text-end whitespace-nowrap">{money(j.total)}</td>
                    <td className="num text-end whitespace-nowrap">{j.materials ? money(j.materials) : "—"}</td>
                    <td className="num text-end font-medium whitespace-nowrap">{signed(j.total - j.materials)}</td>
                    <td className="num text-end whitespace-nowrap">{pct(j.total - j.materials, j.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td className="px-4 py-3" colSpan={2}>
                    {t.common.total}
                  </td>
                  <td className="num px-4 py-3 text-end whitespace-nowrap">{money(sales)}</td>
                  <td className="num px-4 py-3 text-end whitespace-nowrap">{money(mat)}</td>
                  <td className="num px-4 py-3 text-end whitespace-nowrap">{signed(sales - mat)}</td>
                  <td className="num px-4 py-3 text-end whitespace-nowrap">{pct(sales - mat, sales)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

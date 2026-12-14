import { Suspense } from "react";
import Link from "next/link";
import { getDb } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { parsePeriod, periodQuery } from "@/lib/period";
import { periodLabels, pickerYears } from "@/lib/finance-ui";
import { trialBalance } from "@/lib/ledger";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/ui";
import { PeriodPicker } from "@/components/finance/period-picker";

export default function TrialBalancePage(props: PageProps<"/[lang]/finance/trial-balance">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TrialBalanceReport {...props} />
    </Suspense>
  );
}

async function TrialBalanceReport({ params, searchParams }: PageProps<"/[lang]/finance/trial-balance">) {
  const { lang, t } = await pageContext(params, { perm: "finance.view" });
  const T = t.finance.tb;
  const today = todayKuwait();
  const period = parsePeriod(await searchParams, today, "year");
  // Balances never look into the future: a period still running is read as at today.
  const asAt = period.to > today ? today : period.to;
  const db = await getDb();
  const [tb, years] = await Promise.all([trialBalance(db, asAt), pickerYears(db, +today.slice(0, 4))]);
  const money = (f: number) => formatMoney(f, lang);
  const cell = (f: number) => (f === 0 ? "" : money(f));
  const name = (a: { nameEn: string; nameAr: string }) => (lang === "ar" ? a.nameAr : a.nameEn);
  const ok = "border-emerald-200 bg-emerald-50 text-emerald-800";
  const bad = "border-red-200 bg-red-50 text-red-800";

  return (
    <>
      <PageHeader title={`${T.title} · ${T.asAt.replace("{date}", formatDate(asAt, lang))}`} subtitle={T.subtitle} />
      <PeriodPicker lang={lang} {...period} years={years} labels={periodLabels(t)} />
      {tb.rows.length === 0 ? (
        <section className="card">
          <EmptyState icon="revenue" message={T.empty} />
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <section className="card min-w-0 lg:col-span-2">
            <div className="table-wrap">
              <table className="table min-w-[32rem]">
                <thead>
                  <tr>
                    <th className="w-20">{t.finance.coa.code}</th>
                    <th>{t.finance.coa.name}</th>
                    <th className="text-end">{T.debit}</th>
                    <th className="text-end">{T.credit}</th>
                  </tr>
                </thead>
                <tbody>
                  {tb.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="num">{r.code}</td>
                      <td>
                        <Link href={`/${lang}/finance/ledger${periodQuery(period)}&account=${r.id}`} className="link">
                          {name(r)}
                        </Link>
                      </td>
                      <td className="num text-end whitespace-nowrap">{cell(r.debitBalance)}</td>
                      <td className="num text-end whitespace-nowrap">{cell(r.creditBalance)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <td />
                    <td className="px-4 py-3">{T.total}</td>
                    <td className="num px-4 py-3 text-end whitespace-nowrap">{money(tb.totalDebit)}</td>
                    <td className="num px-4 py-3 text-end whitespace-nowrap">{money(tb.totalCredit)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
          <div className="min-w-0 space-y-4">
            <p role="status" className={`rounded-lg border px-3 py-2 text-sm font-medium ${tb.balanced ? ok : bad}`}>
              {tb.balanced ? T.balanced : T.unbalanced.replace("{amount}", money(Math.abs(tb.totalDebit - tb.totalCredit)))}
            </p>
            <section className="card card-pad">
              <h2 className="section-title mb-3">{T.equation}</h2>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-muted">{T.assets}</dt>
                <dd className="num text-end font-medium">{money(tb.assets)}</dd>
                <dt className="text-muted">{T.liabilities}</dt>
                <dd className="num text-end">{money(tb.liabilities)}</dd>
                <dt className="text-muted">{T.equity}</dt>
                <dd className="num text-end">{money(tb.equity)}</dd>
              </dl>
              <p role="status" className={`mt-3 rounded-lg border px-3 py-2 text-sm font-medium ${tb.equationHolds ? ok : bad}`}>
                {tb.equationHolds ? T.equationOk : T.equationBad}
              </p>
            </section>
          </div>
        </div>
      )}
    </>
  );
}

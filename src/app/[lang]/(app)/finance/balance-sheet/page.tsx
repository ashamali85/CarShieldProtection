import { Suspense } from "react";
import { getDb } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { addDaysIso } from "@/lib/hr";
import { parsePeriod, periodQuery } from "@/lib/period";
import { periodLabels, pickerYears } from "@/lib/finance-ui";
import { ensureSchedules } from "@/lib/schedules";
import { balanceSheet, balanceSheetLines } from "@/lib/statements";
import { PageHeader, PageSkeleton } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { ExportButtons } from "@/components/finance/export-buttons";
import { PeriodPicker } from "@/components/finance/period-picker";
import { Statement } from "@/components/finance/statement";

export default function Page(props: PageProps<"/[lang]/finance/balance-sheet">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Report {...props} />
    </Suspense>
  );
}

async function Report({ params, searchParams }: PageProps<"/[lang]/finance/balance-sheet">) {
  const { lang, t } = await pageContext(params, { perm: "finance.view" });
  const R = t.finance.reports;
  const today = todayKuwait();
  const period = parsePeriod(await searchParams, today);
  const db = await getDb();
  await ensureSchedules(db, today);
  // Balances never look into the future: a period still running is read as at today.
  const asAt = period.to > today ? today : period.to;
  const [cur, prev, years] = await Promise.all([balanceSheet(db, asAt), balanceSheet(db, addDaysIso(period.from, -1)), pickerYears(db, +today.slice(0, 4))]);
  const money = (f: number) => formatMoney(Math.round(f), lang);
  const ok = "border-emerald-200 bg-emerald-50 text-emerald-800";
  const bad = "border-red-200 bg-red-50 text-red-800";

  return (
    <>
      <PageHeader
        title={`${R.balanceTitle} · ${R.asAt.replace("{date}", formatDate(asAt, lang))}`}
        subtitle={R.balanceSubtitle}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <ExportButtons href={`/${lang}/finance/export/balance${periodQuery(period)}`} t={t} />
            <PrintButton label={t.common.print} />
          </div>
        }
      />
      <PeriodPicker lang={lang} {...period} years={years} labels={periodLabels(t)} />
      <p role="status" className={`mb-4 rounded-lg border px-3 py-2 text-sm font-medium ${cur.balanced ? ok : bad}`}>
        {cur.balanced ? R.balanced : R.notBalanced.replace("{amount}", money(Math.abs(cur.totalAssets - cur.totalLiabilities - cur.totalEquity)))}
      </p>
      <section className="card">
        <Statement lines={balanceSheetLines(cur, prev, t, lang)} money={money} headings={{ item: "", current: formatDate(asAt, lang), previous: t.finance.period.previous, change: t.finance.period.change }} />
      </section>

    </>
  );
}

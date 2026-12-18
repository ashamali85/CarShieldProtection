import { Suspense } from "react";
import { getDb } from "@/db";
import { formatMoney } from "@/i18n";
import { pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { parsePeriod, periodQuery, previousPeriod } from "@/lib/period";
import { periodLabels, periodTitle, pickerYears } from "@/lib/finance-ui";
import { ensureSchedules } from "@/lib/schedules";
import { cashFlow, cashFlowLines } from "@/lib/statements";
import { PageHeader, PageSkeleton } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { ExportButtons } from "@/components/finance/export-buttons";
import { PeriodPicker } from "@/components/finance/period-picker";
import { Statement } from "@/components/finance/statement";

export default function Page(props: PageProps<"/[lang]/finance/cashflow">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Report {...props} />
    </Suspense>
  );
}

async function Report({ params, searchParams }: PageProps<"/[lang]/finance/cashflow">) {
  const { lang, t } = await pageContext(params, { perm: "finance.view" });
  const R = t.finance.reports;
  const today = todayKuwait();
  const period = parsePeriod(await searchParams, today);
  const prevRange = previousPeriod(period);
  const db = await getDb();
  await ensureSchedules(db, today);
  const [cur, prev, years] = await Promise.all([cashFlow(db, period.from, period.to), cashFlow(db, prevRange.from, prevRange.to), pickerYears(db, +today.slice(0, 4))]);
  const money = (f: number) => formatMoney(Math.round(f), lang);
  const ok = "border-emerald-200 bg-emerald-50 text-emerald-800";
  const bad = "border-red-200 bg-red-50 text-red-800";

  return (
    <>
      <PageHeader
        title={`${t.finance.cashflow.title} · ${periodTitle(period, lang)}`}
        subtitle={R.cashSubtitle}
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <ExportButtons href={`/${lang}/finance/export/cashflow${periodQuery(period)}`} t={t} />
            <PrintButton label={t.common.print} />
          </div>
        }
      />
      <PeriodPicker lang={lang} {...period} years={years} labels={periodLabels(t)} />
      <p role="status" className={`mb-4 rounded-lg border px-3 py-2 text-sm font-medium ${cur.ties ? ok : bad}`}>
        {cur.ties ? R.cashTies : R.cashOff}
      </p>
      <section className="card">
        <Statement lines={cashFlowLines(cur, prev, t, lang)} money={money} headings={{ item: "", current: periodTitle(period, lang), previous: t.finance.period.previous, change: t.finance.period.change }} />
      </section>
      <p className="mt-4 text-sm text-muted">{R.cashNote}</p>
    </>
  );
}

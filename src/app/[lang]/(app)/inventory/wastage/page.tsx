import { Suspense } from "react";
import Link from "next/link";
import { and, desc, eq, gte, lt } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDateTime, formatQty } from "@/i18n";
import { pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { parsePeriod } from "@/lib/period";
import { periodLabels, periodTitle, pickerYears } from "@/lib/finance-ui";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/ui";
import { InventoryTabs } from "@/components/area-tabs";
import { PeriodPicker } from "@/components/finance/period-picker";

export default function WastagePage(props: PageProps<"/[lang]/inventory/wastage">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Wastage {...props} />
    </Suspense>
  );
}

/** Wastage (offcuts) used on jobs instead of new stock, and sample tests, for a period, with totals per material. */
async function Wastage({ params, searchParams }: PageProps<"/[lang]/inventory/wastage">) {
  const { lang, t } = await pageContext(params, { perm: "inventory.view" });
  const I = t.inventory;
  const N = t.jobs.noStock;
  const today = todayKuwait();
  const period = parsePeriod(await searchParams, today);
  const db = await getDb();
  const W = schema.jobMaterialNotes;
  // Kuwait dates (UTC+3) to instants.
  const from = new Date(`${period.from}T00:00:00+03:00`);
  const to = new Date(new Date(`${period.to}T00:00:00+03:00`).getTime() + 86_400_000);

  const [rows, years] = await Promise.all([
    db
      .select({ note: W, item: schema.inventoryItems, job: { id: schema.jobs.id, code: schema.jobs.code }, by: schema.users.name })
      .from(W)
      .innerJoin(schema.jobs, eq(schema.jobs.id, W.jobId))
      .leftJoin(schema.inventoryItems, eq(schema.inventoryItems.id, W.itemId))
      .leftJoin(schema.users, eq(schema.users.id, W.userId))
      .where(and(gte(W.createdAt, from), lt(W.createdAt, to)))
      .orderBy(desc(W.createdAt)),
    pickerYears(db, +today.slice(0, 4)),
  ]);

  // Total wastage per material in the period.
  const totals = new Map<string, { name: string; unit: string; qty: number; jobs: number }>();
  for (const { note, item } of rows) {
    if (note.kind !== "wastage" || !item || note.quantityMilli == null) continue;
    const cur = totals.get(item.id) ?? { name: lang === "ar" ? item.nameAr : item.nameEn, unit: I.units[item.unit], qty: 0, jobs: 0 };
    cur.qty += note.quantityMilli;
    cur.jobs += 1;
    totals.set(item.id, cur);
  }
  const samples = rows.filter((r) => r.note.kind === "sample").length;

  return (
    <>
      <PageHeader title={`${I.wastageTitle} · ${periodTitle(period, lang)}`} subtitle={I.wastageSubtitle} />
      <InventoryTabs lang={lang} t={t} current="wastage" />
      <div className="mt-4">
        <PeriodPicker lang={lang} {...period} years={years} labels={periodLabels(t)} />
      </div>

      {rows.length === 0 ? (
        <div className="card">
          <EmptyState message={I.wastageEmpty} icon={null} />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <section className="card lg:order-2">
            <h2 className="section-title border-b border-line px-4 py-3 sm:px-6">{I.wastageTotals}</h2>
            <ul>
              {[...totals.values()]
                .sort((a, b) => b.qty - a.qty)
                .map((x) => (
                  <li key={x.name} className="flex items-baseline justify-between gap-3 border-b border-line px-4 py-3 text-sm sm:px-6">
                    <span>
                      {x.name}
                      <span className="block text-xs text-muted">
                        {x.jobs} × {I.job}
                      </span>
                    </span>
                    <span className="num font-semibold whitespace-nowrap">
                      {formatQty(x.qty, lang)} {x.unit}
                    </span>
                  </li>
                ))}
              {samples > 0 && (
                <li className="flex items-baseline justify-between gap-3 px-4 py-3 text-sm sm:px-6">
                  <span>{N.sampleTest}</span>
                  <span className="num font-semibold">{samples}</span>
                </li>
              )}
            </ul>
          </section>

          <section className="card min-w-0 lg:col-span-2">
            <div className="table-wrap">
              <table className="table [&_td]:px-3 [&_th]:px-3 [&_th]:whitespace-nowrap">
                <thead>
                  <tr>
                    <th>{t.common.date}</th>
                    <th>{I.job}</th>
                    <th>{I.kindCol}</th>
                    <th>{I.item}</th>
                    <th className="text-end">{I.quantity}</th>
                    <th>{I.recordedBy}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ note, item, job, by }) => (
                    <tr key={note.id}>
                      <td className="whitespace-nowrap text-muted">{formatDateTime(note.createdAt, lang)}</td>
                      <td className="whitespace-nowrap">
                        <Link href={`/${lang}/jobs/${job.id}`} className="link">
                          <bdi className="num">{job.code}</bdi>
                        </Link>
                      </td>
                      <td className="whitespace-nowrap">{note.kind === "wastage" ? N.wastageUsed : N.sampleTest}</td>
                      <td>
                        {item ? (lang === "ar" ? item.nameAr : item.nameEn) : "—"}
                        {note.note && <span className="block text-xs text-muted">{note.note}</span>}
                      </td>
                      <td className="num whitespace-nowrap text-end">
                        {note.quantityMilli != null && item ? `${formatQty(note.quantityMilli, lang)} ${I.units[item.unit]}` : "—"}
                      </td>
                      <td className="text-muted">{by ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

import { Suspense } from "react";
import { desc } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { getFinanceSettings } from "@/lib/finance";
import { closeYearAction, closingAction, saveLock } from "@/lib/actions/accounting";
import { PageHeader, PageSkeleton } from "@/components/ui";
import { ActionForm, Field, SubmitButton } from "@/components/forms";

export default function Page(props: PageProps<"/[lang]/finance/closing">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Closing {...props} />
    </Suspense>
  );
}

async function Closing({ params }: PageProps<"/[lang]/finance/closing">) {
  const { lang, t } = await pageContext(params, { perm: "finance.accounting" });
  const C = t.finance.closing;
  const today = todayKuwait();
  const db = await getDb();
  const [settings, closings] = await Promise.all([getFinanceSettings(db), db.select().from(schema.yearClosings).orderBy(desc(schema.yearClosings.year))]);
  const money = (f: number) => formatMoney(Math.abs(f), lang);
  const lastYear = +today.slice(0, 4) - 1;
  const years = Array.from({ length: 5 }, (_, i) => lastYear - i).filter((y) => y >= +settings.openingDate.slice(0, 4) - 1 && !closings.some((c) => c.year === y));
  const button = (id: string, what: string, label: string, cls = "btn-secondary") => (
    <ActionForm action={closingAction} hidden={{ lang, id, what }} className="contents">
      <SubmitButton className={`${cls} min-h-9 px-3 text-sm`} pendingLabel={t.common.saving}>
        {label}
      </SubmitButton>
    </ActionForm>
  );

  return (
    <>
      <PageHeader title={C.title} subtitle={C.subtitle} />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card card-pad">
          <h2 className="section-title">{C.lockTitle}</h2>
          <p role="status" className="mt-1 mb-3 text-sm font-medium">
            {settings.lockedThrough ? C.lockedNow.replace("{date}", formatDate(settings.lockedThrough, lang)) : C.notLocked}
          </p>
          <ActionForm action={saveLock} hidden={{ lang }} className="space-y-4" resetOnSuccess={false} successMessage={t.finance.bank.openingSaved}>
            <Field label={C.lockedThrough} name="lockedThrough" type="date" defaultValue={settings.lockedThrough ?? ""} hint={C.lockHint} optionalLabel={t.common.optional} />
            <SubmitButton className="btn-primary" pendingLabel={t.common.saving}>
              {C.saveLock}
            </SubmitButton>
          </ActionForm>
        </section>
        <section className="card card-pad">
          <h2 className="section-title">{C.yearTitle}</h2>
          <p className="hint mb-4">{C.yearHint}</p>
          {years.length === 0 ? (
            <p className="text-sm text-muted">{C.yearNotOver}</p>
          ) : (
            <ActionForm action={closeYearAction} hidden={{ lang }} className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="f-year" className="label">
                  {C.year}
                </label>
                <select id="f-year" name="year" className="input num w-32" defaultValue={String(years[0])}>
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              <SubmitButton className="btn-primary" pendingLabel={t.common.saving}>
                {C.close}
              </SubmitButton>
            </ActionForm>
          )}
        </section>
      </div>
      <section className="card mt-6">
        <h2 className="section-title border-b border-line px-4 py-3.5 sm:px-6">{C.closedYears}</h2>
        {closings.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted sm:px-6">{C.noYears}</p>
        ) : (
          <ul className="divide-y divide-line">
            {closings.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
                <p>
                  <span className="num font-semibold">{c.year}</span> · {c.profitFils < 0 ? C.loss : C.profit} <span className="num font-medium">{money(c.profitFils)}</span>
                  <span className="ms-2 text-sm text-muted">{c.allocated ? C.shared : C.notShared}</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {c.allocated ? button(c.id, "unallocate", C.unshare) : button(c.id, "allocate", C.share, "btn-primary")}
                  {button(c.id, "reopen", C.reopen)}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="border-t border-line px-4 py-3 text-sm text-muted sm:px-6">{C.shareHint}</p>
      </section>
    </>
  );
}

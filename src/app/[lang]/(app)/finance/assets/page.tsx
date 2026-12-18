import { Suspense } from "react";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { pageContext, first } from "@/lib/page";
import { can } from "@/lib/auth";
import { todayKuwait } from "@/lib/dates";
import { accountBalances, naturalBalance } from "@/lib/ledger";
import { isFixedAssetAccount } from "@/lib/posting";
import { ensureSchedules } from "@/lib/schedules";
import { getFinanceSettings } from "@/lib/finance";
import { deleteAsset, saveAsset, saveAssetLife } from "@/lib/actions/accounting";
import { EmptyState, PageHeader, PageSkeleton, Stat } from "@/components/ui";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { RowDelete } from "@/components/finance/row-delete";

export default function Page(props: PageProps<"/[lang]/finance/assets">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Assets {...props} />
    </Suspense>
  );
}

async function Assets({ params, searchParams }: PageProps<"/[lang]/finance/assets">) {
  const { lang, t, user } = await pageContext(params, { perm: "finance.view" });
  const A = t.finance.assets;
  const canManage = can(user, "finance.manage");
  const today = todayKuwait();
  const editId = first((await searchParams).edit);
  const db = await getDb();
  await ensureSchedules(db, today);
  const [assets, charged, balances, settings] = await Promise.all([
    db.select().from(schema.fixedAssets).orderBy(schema.fixedAssets.acquiredOn, schema.fixedAssets.name),
    db.select().from(schema.ledgerSchedules).where(eq(schema.ledgerSchedules.kind, "depreciation")),
    accountBalances(db, { to: today }),
    getFinanceSettings(db),
  ]);
  const thisMonth = today.slice(0, 7);
  const rows = assets.map((a) => {
    // Months up to last month are charged in full; the current month is charged at its end.
    const done = a.disposedOn ? a.costFils : Math.min(charged.filter((c) => c.refId === a.id && c.month < thisMonth).reduce((n, c) => n + c.amountFils, 0), a.costFils);
    return { ...a, charged: done, value: a.costFils - done, monthly: Math.floor(a.costFils / a.lifeMonths) };
  });
  const live = rows.filter((r) => !r.disposedOn);
  const totalCost = live.reduce((n, r) => n + r.costFils, 0);
  const totalValue = live.reduce((n, r) => n + r.value, 0);
  const booksValue = balances.filter((b) => isFixedAssetAccount(b) || b.systemKey === "accumulated_depreciation").reduce((n, b) => n + b.balance, 0);
  const bal = (key: string, type: "asset" | "liability") => naturalBalance(type, balances.find((b) => b.systemKey === key)?.balance ?? 0);
  const money = (f: number) => formatMoney(f, lang);
  const editing = canManage ? rows.find((r) => r.id === editId) : undefined;
  const del = { delete: A.delete, confirm: t.finance.bills.deleteConfirm, cancel: t.common.cancel, saving: t.common.saving };

  return (
    <>
      <PageHeader title={A.title} subtitle={A.subtitle} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label={A.totalCost} value={money(totalCost)} />
        <Stat label={A.totalValue} value={money(totalValue)} />
        <Stat label={A.booksValue} value={money(booksValue)} />
      </div>
      <div className="mt-4 grid gap-6 lg:grid-cols-3">
        <section className="card min-w-0 lg:col-span-2">
          {rows.length === 0 ? (
            <EmptyState icon="jobs" message={A.empty} />
          ) : (
            <div className="table-wrap">
              <table className="table min-w-[46rem]">
                <thead>
                  <tr>
                    <th>{A.name}</th>
                    <th>{A.bought}</th>
                    <th className="text-end">{A.cost}</th>
                    <th className="text-end">{A.life}</th>
                    <th className="text-end">{A.charged}</th>
                    <th className="text-end">{A.value}</th>
                    <th>{A.status}</th>
                    {canManage && <th />}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="auto-dir font-medium">{r.name}</td>
                      <td className="num whitespace-nowrap">{formatDate(r.acquiredOn, lang)}</td>
                      <td className="num text-end whitespace-nowrap">{money(r.costFils)}</td>
                      <td className="num text-end whitespace-nowrap">{A.months.replace("{n}", String(r.lifeMonths))}</td>
                      <td className="num text-end whitespace-nowrap">{money(r.charged)}</td>
                      <td className="num text-end font-medium whitespace-nowrap">{money(r.value)}</td>
                      <td className="text-sm whitespace-nowrap">{r.disposedOn ? A.disposed.replace("{date}", formatDate(r.disposedOn, lang)) : r.value === 0 ? A.fullyCharged : A.inUse}</td>
                      {canManage && (
                        <td className="text-end whitespace-nowrap">
                          <Link href={`/${lang}/finance/assets?edit=${r.id}`} className="link text-sm">
                            {A.edit}
                          </Link>
                          {!r.expenseId && !r.billId && <RowDelete action={deleteAsset} hidden={{ lang, id: r.id }} labels={del} />}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <div className="grid min-w-0 content-start gap-6 [&>*]:min-w-0">
          {canManage && (
            <section className="card card-pad">
              <h2 className="section-title">{editing ? A.editTitle : A.addTitle}</h2>
              {!editing && <p className="hint mb-4">{A.addHint}</p>}
              <ActionForm key={editing?.id ?? "new"} action={saveAsset} hidden={{ lang, id: editing?.id ?? "" }} className="space-y-4">
                <Field label={A.name} name="name" required defaultValue={editing?.name} />
                {!editing && <Field label={A.acquiredOn} name="acquiredOn" type="date" required defaultValue={today} max={today} />}
                {!editing && <Field label={A.cost} name="cost" required inputMode="decimal" dir="ltr" placeholder="0.000" />}
                <Field label={A.lifeMonths} name="lifeMonths" required inputMode="numeric" dir="ltr" defaultValue={String(editing?.lifeMonths ?? settings.assetLifeMonths)} />
                {editing && <Field label={A.disposedOn} name="disposedOn" type="date" defaultValue={editing.disposedOn ?? ""} max={today} hint={A.disposedHint} optionalLabel={t.common.optional} />}
                <div className="flex flex-wrap gap-2">
                  <SubmitButton className="btn-primary" pendingLabel={t.common.saving}>
                    {A.save}
                  </SubmitButton>
                  {editing && (
                    <Link href={`/${lang}/finance/assets`} className="btn-secondary">
                      {t.common.cancel}
                    </Link>
                  )}
                </div>
              </ActionForm>
            </section>
          )}
          {canManage && (
            <section className="card card-pad">
              <ActionForm action={saveAssetLife} hidden={{ lang }} className="space-y-4" resetOnSuccess={false} successMessage={t.finance.bank.openingSaved}>
                <Field label={A.defaultLife} name="assetLifeMonths" required inputMode="numeric" dir="ltr" defaultValue={String(settings.assetLifeMonths)} hint={A.defaultLifeHint} />
                <SubmitButton className="btn-secondary" pendingLabel={t.common.saving}>
                  {A.save}
                </SubmitButton>
              </ActionForm>
            </section>
          )}
          <section className="card card-pad">
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-3 text-sm">
              <dt>
                <span className="font-medium text-ink">{A.prepaidTitle}</span>
                <span className="block text-muted">{A.prepaidHint}</span>
              </dt>
              <dd className="num text-end font-medium">{money(bal("prepaid", "asset"))}</dd>
              <dt className="font-medium text-ink">{A.depositsTitle}</dt>
              <dd className="num text-end font-medium">{money(bal("deposits", "asset"))}</dd>
              <dt className="font-medium text-ink">{A.loansTitle}</dt>
              <dd className="num text-end font-medium">{money(bal("loans", "liability"))}</dd>
            </dl>
          </section>
        </div>
      </div>
    </>
  );
}

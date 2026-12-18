import { PAYMENT_METHODS } from "@/lib/payment-methods";
import { Suspense } from "react";
import Link from "next/link";
import { asc, desc, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { first, pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { can } from "@/lib/auth";
import { accountBalances } from "@/lib/ledger";
import { moneyAccounts } from "@/lib/posting";
import { savePartner, saveShares } from "@/lib/actions/partners";
import { saveCashEntry } from "@/lib/actions/finance";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { PageHeader, PageSkeleton } from "@/components/ui";
import { AccountSelect } from "@/components/finance/account-select";

export default function PartnersPage(props: PageProps<"/[lang]/finance/partners">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Partners {...props} />
    </Suspense>
  );
}

async function Partners({ params, searchParams }: PageProps<"/[lang]/finance/partners">) {
  const { lang, t, user } = await pageContext(params, { perm: "finance.view" });
  const canManage = can(user, "finance.manage");
  const P = t.finance.partners;
  const today = todayKuwait();
  const db = await getDb();
  const [partners, balances, entries, accounts] = await Promise.all([
    db.select().from(schema.partners).orderBy(asc(schema.partners.createdAt), asc(schema.partners.name)),
    accountBalances(db, { to: today }),
    db.select().from(schema.cashEntries).where(inArray(schema.cashEntries.kind, ["capital_in", "owner_drawing"])).orderBy(desc(schema.cashEntries.date), desc(schema.cashEntries.createdAt)),
    moneyAccounts(db, { activeOnly: true }),
  ]);
  const shares = entries.length ? await db.select().from(schema.cashEntryShares).where(inArray(schema.cashEntryShares.cashEntryId, entries.map((e) => e.id))) : [];
  const editId = first((await searchParams).edit);
  const editing = canManage ? partners.find((p) => p.id === editId) : undefined;
  const name = (p: { name: string; nameAr: string }) => (lang === "ar" ? p.nameAr : p.name);
  const kwd = (f: number) => formatMoney(f, lang);
  // Equity accounts carry credit balances; shown positive when the business owes the partner.
  const owed = (accountId: string) => -(balances.find((a) => a.id === accountId)?.balance ?? 0);
  const pct = (bp: number) => `${(bp / 100).toFixed(bp % 100 === 0 ? 0 : 2)}%`;
  const activePartners = partners.filter((p) => p.active);
  const totalBp = activePartners.reduce((n, p) => n + p.ownershipBp, 0);
  const base = `/${lang}/finance`;
  const fils = (f: number) => (f / 1000).toFixed(3);

  return (
    <>
      <PageHeader title={P.title} subtitle={P.subtitle} />
      {partners.length > 0 && totalBp !== 10000 && (
        <p role="status" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {P.ownershipWarning.replace("{total}", (totalBp / 100).toFixed(totalBp % 100 === 0 ? 0 : 2))}
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <section className="card min-w-0">
            <div className="table-wrap">
              <table className="table min-w-[36rem]">
                <thead>
                  <tr>
                    <th>{P.partner}</th>
                    <th className="text-end">{P.ownership}</th>
                    <th className="text-end">{P.capital}</th>
                    <th className="text-end" title={P.currentHint}>
                      {P.current}
                    </th>
                    <th className="text-end">{P.total}</th>
                    <th>
                      <span className="sr-only">{t.common.actions}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {partners.map((p) => (
                    <tr key={p.id} className={p.active ? "" : "text-muted"}>
                      <td className="font-medium">
                        {name(p)}
                        {!p.active && <span className="badge ms-2 bg-red-50 text-red-700">{P.inactive}</span>}
                      </td>
                      <td className="num text-end">{pct(p.ownershipBp)}</td>
                      <td className="num text-end whitespace-nowrap">
                        <Link href={`${base}/ledger?account=${p.capitalAccountId}&p=year`} className="link" title={P.statement}>
                          {kwd(owed(p.capitalAccountId))}
                        </Link>
                      </td>
                      <td className="num text-end whitespace-nowrap">
                        <Link href={`${base}/ledger?account=${p.currentAccountId}&p=year`} className="link" title={P.statement}>
                          {kwd(owed(p.currentAccountId))}
                        </Link>
                      </td>
                      <td className="num text-end font-medium whitespace-nowrap">{kwd(owed(p.capitalAccountId) + owed(p.currentAccountId))}</td>
                      <td>
                        <span className="flex justify-end">
                          {canManage && (
                            <Link href={`${base}/partners?edit=${p.id}`} className="link text-sm" scroll={false}>
                              {P.edit}
                            </Link>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                {partners.length > 1 && (
                  <tfoot>
                    <tr className="font-semibold">
                      <td className="px-4 py-3">{t.finance.tb.total}</td>
                      <td className="num px-4 py-3 text-end">{pct(totalBp)}</td>
                      <td className="num px-4 py-3 text-end whitespace-nowrap">{kwd(partners.reduce((n, p) => n + owed(p.capitalAccountId), 0))}</td>
                      <td className="num px-4 py-3 text-end whitespace-nowrap">{kwd(partners.reduce((n, p) => n + owed(p.currentAccountId), 0))}</td>
                      <td className="num px-4 py-3 text-end whitespace-nowrap">{kwd(partners.reduce((n, p) => n + owed(p.capitalAccountId) + owed(p.currentAccountId), 0))}</td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <p className="hint px-4 pb-3 sm:px-6">{P.currentHint}</p>
          </section>

          <section className="card min-w-0">
            <div className="border-b border-line px-4 py-3 sm:px-6">
              <h2 className="section-title">{P.entriesTitle}</h2>
              <p className="hint">{P.entriesHint}</p>
            </div>
            {entries.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted sm:px-6">{P.noEntries}</p>
            ) : (
              <ul className="divide-y divide-line">
                {entries.map((e) => {
                  const mine = shares.filter((s) => s.cashEntryId === e.id);
                  const assigned = mine.reduce((n, s) => n + s.amountFils, 0) === e.amountFils;
                  return (
                    <li key={e.id} className="px-4 py-3 sm:px-6">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                        <p className="text-sm">
                          <span className="num text-muted">{formatDate(e.date, lang)}</span> · <span className="font-medium">{e.kind === "capital_in" ? P.put : P.took}</span>
                          {e.description && <span className="auto-dir text-muted"> · {e.description}</span>}
                        </p>
                        <p className="num text-sm font-semibold whitespace-nowrap">{kwd(e.amountFils)}</p>
                      </div>
                      <p className={`mt-1 text-sm ${assigned ? "text-muted" : "font-medium text-red-700"}`}>
                        {assigned ? mine.map((s) => `${name(partners.find((p) => p.id === s.partnerId) ?? { name: "?", nameAr: "?" })}: ${kwd(s.amountFils)}`).join(lang === "ar" ? "، " : ", ") : P.unassigned}
                      </p>
                      {canManage && (
                        <details className="mt-2">
                          <summary className="link cursor-pointer text-sm">{P.change}</summary>
                          <ActionForm action={saveShares} hidden={{ lang, cashEntryId: e.id }} className="mt-3 space-y-3" resetOnSuccess={false} successMessage={P.splitSaved}>
                            <div className="grid gap-3 sm:grid-cols-2">
                              {partners.map((p) => (
                                <Field
                                  key={p.id}
                                  id={`share-${e.id}-${p.id}`}
                                  label={name(p)}
                                  name={`share_${p.id}`}
                                  inputMode="decimal"
                                  dir="ltr"
                                  placeholder="0.000"
                                  defaultValue={mine.find((s) => s.partnerId === p.id) ? fils(mine.find((s) => s.partnerId === p.id)!.amountFils) : ""}
                                />
                              ))}
                            </div>
                            <p className="hint">{P.splitHint.replace("{amount}", kwd(e.amountFils))}</p>
                            <SubmitButton className="btn-secondary" pendingLabel={t.common.saving}>
                              {P.saveSplit}
                            </SubmitButton>
                          </ActionForm>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {canManage && (
          <div className="min-w-0 space-y-6">
            {activePartners.length > 0 &&
              (["capital_in", "owner_drawing"] as const).map((kind) => (
                <section key={kind} className="card card-pad">
                  <h2 className="section-title">{kind === "capital_in" ? P.addedTitle : P.tookTitle}</h2>
                  <p className="hint mb-4">{kind === "capital_in" ? P.addedHint : P.tookHint}</p>
                  <ActionForm action={saveCashEntry} hidden={{ lang, kind }} className="space-y-4" successMessage={P.recorded}>
                    <div>
                      <label htmlFor={`partner-${kind}`} className="label">
                        {P.partner}
                      </label>
                      <select id={`partner-${kind}`} name="partnerId" className="input" required defaultValue="">
                        <option value="" disabled>
                          —
                        </option>
                        {activePartners.map((p) => (
                          <option key={p.id} value={p.id}>
                            {name(p)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Field id={`amount-${kind}`} label={P.amount} name="amount" required inputMode="decimal" dir="ltr" placeholder="0.000" />
                      <Field id={`date-${kind}`} label={P.date} name="date" type="date" required defaultValue={today} />
                    </div>
                    <div>
                      <label htmlFor={`method-${kind}`} className="label">
                        {t.invoices.method}
                      </label>
                      <select id={`method-${kind}`} name="method" className="input" defaultValue="transfer">
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {t.invoices.methods[m]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <AccountSelect id={`account-${kind}`} label={t.finance.bank.moneyAccount} accounts={accounts} lang={lang} auto={t.finance.bank.auto} />
                    <Field id={`note-${kind}`} label={P.note} name="description" optionalLabel={t.common.optional} />
                    <SubmitButton className="btn-primary w-full" pendingLabel={t.common.saving}>
                      {P.record}
                    </SubmitButton>
                  </ActionForm>
                </section>
              ))}
            <section className="card card-pad">
              <h2 className="section-title mb-4">{editing ? P.editTitle : P.add}</h2>
              <ActionForm key={editing?.id ?? "new"} action={savePartner} hidden={{ lang, id: editing?.id ?? "" }} className="space-y-4">
                <Field label={P.nameEn} name="name" required dir="ltr" defaultValue={editing?.name} />
                <Field label={P.nameAr} name="nameAr" dir="rtl" defaultValue={editing?.nameAr} optionalLabel={t.common.optional} />
                <Field label={P.ownershipPct} name="ownership" required inputMode="decimal" dir="ltr" placeholder="25" defaultValue={editing ? String(editing.ownershipBp / 100) : ""} />
                {editing && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="active" defaultChecked={editing.active} className="size-4" />
                    {P.active}
                  </label>
                )}
                <div className="flex gap-2">
                  <SubmitButton className="btn-primary flex-1" pendingLabel={t.common.saving}>
                    {P.save}
                  </SubmitButton>
                  {editing && (
                    <Link href={`${base}/partners`} className="btn-secondary" scroll={false}>
                      {t.common.cancel}
                    </Link>
                  )}
                </div>
              </ActionForm>
            </section>
          </div>
        )}
      </div>
    </>
  );
}

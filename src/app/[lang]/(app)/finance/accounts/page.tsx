import { Suspense } from "react";
import Link from "next/link";
import { asc } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatMoney } from "@/i18n";
import { first, pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { can } from "@/lib/auth";
import { ACCOUNT_TYPES, accountBalances, naturalBalance } from "@/lib/ledger";
import { saveAccount } from "@/lib/actions/ledger";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { PageHeader, PageSkeleton } from "@/components/ui";

export default function AccountsPage(props: PageProps<"/[lang]/finance/accounts">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Accounts {...props} />
    </Suspense>
  );
}

async function Accounts({ params, searchParams }: PageProps<"/[lang]/finance/accounts">) {
  const { lang, t, user } = await pageContext(params, { perm: "finance.view" });
  const canManage = can(user, "finance.accounting");
  const C = t.finance.coa;
  const db = await getDb();
  const [accounts, categories] = await Promise.all([accountBalances(db, { to: todayKuwait() }), db.select().from(schema.expenseCategories).orderBy(asc(schema.expenseCategories.sortOrder), asc(schema.expenseCategories.nameEn))]);
  const editId = first((await searchParams).edit);
  const editing = canManage ? accounts.find((a) => a.id === editId) : undefined;
  const name = (a: { nameEn: string; nameAr: string }) => (lang === "ar" ? a.nameAr : a.nameEn);
  const pending = categories.filter((c) => c.active && !c.accountId);
  const base = `/${lang}/finance`;

  return (
    <>
      <PageHeader title={C.title} subtitle={C.subtitle} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          {ACCOUNT_TYPES.map((type) => {
            const rows = accounts.filter((a) => a.type === type);
            if (rows.length === 0) return null;
            return (
              <section key={type} className="card min-w-0">
                <h2 className="section-title px-4 pt-4 pb-3">{C.types[type]}</h2>
                <div className="table-wrap">
                  <table className="table min-w-[30rem]">
                    <thead>
                      <tr>
                        <th className="w-20">{C.code}</th>
                        <th>{C.name}</th>
                        <th className="text-end">{C.balance}</th>
                        <th>
                          <span className="sr-only">{t.common.actions}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((a) => (
                        <tr key={a.id} className={a.active ? "" : "text-muted"}>
                          <td className="num">{a.code}</td>
                          <td>
                            <Link href={`${base}/ledger?account=${a.id}&p=year`} className="link" title={C.view}>
                              {name(a)}
                            </Link>
                            {a.systemKey && <span className="badge ms-2 bg-silver-100 text-muted">{C.builtIn}</span>}
                            {!a.active && <span className="badge ms-2 bg-red-50 text-red-700">{C.inactive}</span>}
                          </td>
                          <td className="num text-end whitespace-nowrap">{formatMoney(naturalBalance(a.type, a.balance), lang)}</td>
                          <td>
                            <span className="flex justify-end">
                              {canManage && (
                                <Link href={`${base}/accounts?edit=${a.id}`} className="link text-sm" scroll={false}>
                                  {C.edit}
                                </Link>
                              )}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
          <p className="hint">{C.balanceNote}</p>
        </div>
        <div className="min-w-0 space-y-6">
          {canManage && (
            <section className="card card-pad content-start">
              <h2 className="section-title mb-4">{editing ? C.editTitle : C.add}</h2>
              {/* The key makes the form start fresh when another account is opened for editing. */}
              <ActionForm key={editing?.id ?? "new"} action={saveAccount} hidden={{ lang, id: editing?.id ?? "" }} className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <Field label={C.code} name="code" required inputMode="numeric" dir="ltr" maxLength={4} placeholder="6500" defaultValue={editing?.code} />
                  <div>
                    <label htmlFor="f-type" className="label">
                      {C.type}
                    </label>
                    <select id="f-type" name="type" className="input" defaultValue={editing?.type ?? "expense"}>
                      {ACCOUNT_TYPES.map((x) => (
                        <option key={x} value={x}>
                          {C.typeOne[x]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <p className="hint !mt-2">{C.codeHint}</p>
                <Field label={C.nameEn} name="nameEn" required dir="ltr" defaultValue={editing?.nameEn} />
                <Field label={C.nameAr} name="nameAr" required dir="rtl" defaultValue={editing?.nameAr} />
                {editing && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="active" defaultChecked={editing.active} className="size-4" />
                    {C.active}
                  </label>
                )}
                {editing?.systemKey && <p className="hint">{C.builtInHint}</p>}
                <div className="flex gap-2">
                  <SubmitButton className="btn-primary flex-1" pendingLabel={t.common.saving}>
                    {C.save}
                  </SubmitButton>
                  {editing && (
                    <Link href={`${base}/accounts`} className="btn-secondary" scroll={false}>
                      {t.common.cancel}
                    </Link>
                  )}
                </div>
              </ActionForm>
            </section>
          )}
          {pending.length > 0 && (
            <section className="card card-pad">
              <h2 className="section-title mb-2">{C.pendingTitle}</h2>
              <p className="text-sm text-muted">{C.pendingText.replace("{list}", pending.map(name).join(lang === "ar" ? "، " : ", "))}</p>
            </section>
          )}
        </div>
      </div>
    </>
  );
}

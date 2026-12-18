import { PAYMENT_METHODS } from "@/lib/payment-methods";
import { Suspense } from "react";
import Link from "next/link";
import { desc } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { can } from "@/lib/auth";
import { accountBalances, naturalBalance } from "@/lib/ledger";
import { openingBalanceOf } from "@/lib/posting";
import { getFinanceSettings } from "@/lib/finance";
import { addMoneyAccount, checkLedger, deleteTransfer, saveOpeningBalance, savePaymentAccounts, saveTransfer } from "@/lib/actions/bank";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { PageHeader, PageSkeleton } from "@/components/ui";
import { AccountSelect } from "@/components/finance/account-select";
import { RowDelete } from "@/components/finance/row-delete";

export default function BankPage(props: PageProps<"/[lang]/finance/bank">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Bank {...props} />
    </Suspense>
  );
}

async function Bank({ params }: PageProps<"/[lang]/finance/bank">) {
  const { lang, t, user } = await pageContext(params, { perm: "finance.view" });
  const canManage = can(user, "finance.manage");
  const canAccounting = can(user, "finance.accounting");
  const B = t.finance.bank;
  const today = todayKuwait();
  const db = await getDb();
  const [balances, transfers, methodRows, settings] = await Promise.all([
    accountBalances(db, { to: today }),
    db.select().from(schema.transfers).orderBy(desc(schema.transfers.date), desc(schema.transfers.createdAt)).limit(30),
    db.select().from(schema.paymentMethodAccounts),
    getFinanceSettings(db),
  ]);
  const money = balances.filter((a) => a.moneyKind);
  const inUse = money.filter((a) => a.active);
  const openings = new Map(await Promise.all(money.map(async (a) => [a.id, await openingBalanceOf(db, a)] as const)));
  const name = (a: { nameEn: string; nameAr: string }) => (lang === "ar" ? a.nameAr : a.nameEn);
  const nameOf = new Map(money.map((a) => [a.id, name(a)]));
  const kwd = (f: number) => formatMoney(f, lang);
  // Money held, less anything owed on credit cards.
  const total = money.reduce((n, a) => n + (a.type === "asset" ? a.balance : -naturalBalance(a.type, a.balance)), 0);
  const methodAccount = new Map(methodRows.map((m) => [m.method, m.accountId]));
  const base = `/${lang}/finance`;

  return (
    <>
      <PageHeader title={B.title} subtitle={B.subtitle} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <section className="card min-w-0">
            <div className="table-wrap">
              <table className="table min-w-[34rem]">
                <thead>
                  <tr>
                    <th>{B.account}</th>
                    <th>{B.kind}</th>
                    <th className="text-end">{B.opening}</th>
                    <th className="text-end">{B.balance}</th>
                  </tr>
                </thead>
                <tbody>
                  {money.map((a) => {
                    const opening = openings.get(a.id);
                    return (
                      <tr key={a.id} className={a.active ? "" : "text-muted"}>
                        <td>
                          <Link href={`${base}/ledger?account=${a.id}&p=year`} className="link" title={B.statement}>
                            {name(a)}
                          </Link>
                          <span className="num block text-xs text-muted">{a.code}</span>
                        </td>
                        <td className="text-muted">{B.kinds[a.moneyKind!]}</td>
                        <td className="num text-end whitespace-nowrap text-muted">{opening ? kwd(opening.amountFils) : "—"}</td>
                        <td className="num text-end font-medium whitespace-nowrap">{kwd(naturalBalance(a.type, a.balance))}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <td className="px-4 py-3" colSpan={3}>
                      {B.total}
                    </td>
                    <td className="num px-4 py-3 text-end whitespace-nowrap">{kwd(total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <section className="card min-w-0">
            <h2 className="section-title border-b border-line px-4 py-3 sm:px-6">{B.transfers}</h2>
            {transfers.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted sm:px-6">{B.noTransfers}</p>
            ) : (
              <div className="table-wrap">
                <table className="table min-w-[34rem]">
                  <thead>
                    <tr>
                      <th>{B.date}</th>
                      <th>{B.from}</th>
                      <th>{B.to}</th>
                      <th className="text-end">{B.amount}</th>
                      <th>
                        <span className="sr-only">{t.common.actions}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {transfers.map((x) => (
                      <tr key={x.id}>
                        <td className="num whitespace-nowrap">{formatDate(x.date, lang)}</td>
                        <td>{nameOf.get(x.fromAccountId) ?? "—"}</td>
                        <td>
                          {nameOf.get(x.toAccountId) ?? "—"}
                          {x.description && <span className="block text-xs text-muted">{x.description}</span>}
                        </td>
                        <td className="num text-end font-medium whitespace-nowrap">{kwd(x.amountFils)}</td>
                        <td>
                          <span className="flex justify-end">
                            {canManage && (
                              <RowDelete action={deleteTransfer} hidden={{ lang, id: x.id }} labels={{ delete: B.delete, confirm: `${B.delete}?`, cancel: t.common.cancel, saving: t.common.saving }} />
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {canManage && (
          <div className="min-w-0 space-y-6">
            <section className="card card-pad">
              <h2 className="section-title">{B.transferTitle}</h2>
              <p className="hint mb-4">{B.transferHint}</p>
              <ActionForm action={saveTransfer} hidden={{ lang }} className="space-y-4" successMessage={B.transferSaved}>
                <AccountSelect name="fromAccountId" label={B.from} accounts={inUse} lang={lang} required />
                <AccountSelect name="toAccountId" label={B.to} accounts={inUse} lang={lang} required />
                <div className="grid grid-cols-2 gap-3">
                  <Field label={B.date} name="date" type="date" required defaultValue={today} />
                  <Field label={B.amount} name="amount" required inputMode="decimal" dir="ltr" placeholder="0.000" />
                </div>
                <Field label={B.note} name="description" optionalLabel={t.common.optional} />
                <SubmitButton className="btn-primary w-full" pendingLabel={t.common.saving}>
                  {B.transfer}
                </SubmitButton>
              </ActionForm>
            </section>

            <section className="card card-pad">
              <h2 className="section-title mb-4">{B.addTitle}</h2>
              <ActionForm action={addMoneyAccount} hidden={{ lang }} className="space-y-4">
                <Field label={B.nameEn} name="nameEn" required dir="ltr" />
                <Field label={B.nameAr} name="nameAr" dir="rtl" optionalLabel={t.common.optional} />
                <div>
                  <label htmlFor="f-kind" className="label">
                    {B.kind}
                  </label>
                  <select id="f-kind" name="kind" className="input" defaultValue="bank">
                    {(["bank", "cash", "petty_cash", "prepaid_card", "credit_card"] as const).map((k) => (
                      <option key={k} value={k}>
                        {B.kinds[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={B.opening} name="opening" inputMode="decimal" dir="ltr" defaultValue="0.000" />
                  <Field label={B.openingDate} name="openingDate" type="date" defaultValue={settings.openingDate} />
                </div>
                <p className="hint !mt-2">{B.openingHint}</p>
                <SubmitButton className="btn-primary w-full" pendingLabel={t.common.saving}>
                  {B.add}
                </SubmitButton>
              </ActionForm>
            </section>

            {canAccounting && (
            <section className="card card-pad">
              <h2 className="section-title">{B.openingTitle}</h2>
              <p className="hint mb-4">{B.openingHint}</p>
              <ActionForm action={saveOpeningBalance} hidden={{ lang }} className="space-y-4" resetOnSuccess={false} successMessage={B.openingSaved}>
                <AccountSelect label={B.account} accounts={inUse} lang={lang} required />
                <div className="grid grid-cols-2 gap-3">
                  <Field label={B.opening} name="opening" required inputMode="decimal" dir="ltr" placeholder="0.000" />
                  <Field label={B.openingDate} name="openingDate" type="date" required defaultValue={settings.openingDate} />
                </div>
                <SubmitButton className="btn-secondary w-full" pendingLabel={t.common.saving}>
                  {B.saveOpening}
                </SubmitButton>
              </ActionForm>
            </section>
            )}

            {canAccounting && (
            <section className="card card-pad">
              <h2 className="section-title">{B.methodsTitle}</h2>
              <p className="hint mb-4">{B.methodsHint}</p>
              <ActionForm action={savePaymentAccounts} hidden={{ lang }} className="space-y-3" resetOnSuccess={false} successMessage={B.methodsSaved}>
                {PAYMENT_METHODS.map((m) => (
                  <AccountSelect key={m} name={`method_${m}`} label={t.invoices.methods[m]} accounts={inUse} lang={lang} defaultValue={methodAccount.get(m)} required />
                ))}
                <SubmitButton className="btn-secondary w-full" pendingLabel={t.common.saving}>
                  {B.saveMethods}
                </SubmitButton>
              </ActionForm>
            </section>
            )}

            <section className="card card-pad">
              <h2 className="section-title">{B.checkTitle}</h2>
              <p className="hint mb-4">{B.checkHint}</p>
              <ActionForm action={checkLedger} hidden={{ lang }} resetOnSuccess={false} successMessage={B.checked}>
                <SubmitButton className="btn-secondary w-full" pendingLabel={t.common.saving}>
                  {B.check}
                </SubmitButton>
              </ActionForm>
            </section>
          </div>
        )}
      </div>
    </>
  );
}

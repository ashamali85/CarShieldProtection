import { PAYMENT_METHODS } from "@/lib/payment-methods";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { can } from "@/lib/auth";
import { moneyAccounts } from "@/lib/posting";
import { deleteBill, deleteBillPayment, payBill } from "@/lib/actions/bills";
import { UUID_RE } from "@/lib/actions/helpers";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { PageHeader, PageSkeleton } from "@/components/ui";
import { AccountSelect } from "@/components/finance/account-select";
import { RowDelete } from "@/components/finance/row-delete";

export default function BillPage(props: PageProps<"/[lang]/finance/bills/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Bill {...props} />
    </Suspense>
  );
}

async function Bill({ params }: PageProps<"/[lang]/finance/bills/[id]">) {
  const { lang, t, user } = await pageContext(params, { perm: "finance.view" });
  const canManage = can(user, "finance.manage");
  const B = t.finance.bills;
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const db = await getDb();
  const [row] = await db
    .select({ bill: schema.bills, supplier: schema.suppliers.name, catEn: schema.expenseCategories.nameEn, catAr: schema.expenseCategories.nameAr })
    .from(schema.bills)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.bills.supplierId))
    .leftJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.bills.categoryId))
    .where(eq(schema.bills.id, id))
    .limit(1);
  if (!row) notFound();
  const { bill } = row;
  const [payments, accounts] = await Promise.all([
    db.select().from(schema.billPayments).where(eq(schema.billPayments.billId, id)).orderBy(asc(schema.billPayments.date), asc(schema.billPayments.createdAt)),
    moneyAccounts(db),
  ]);
  const paid = payments.reduce((n, p) => n + p.amountFils, 0);
  const balance = bill.amountFils - paid;
  const today = todayKuwait();
  const kwd = (f: number) => formatMoney(f, lang);
  const accountName = (accountId: string) => {
    const a = accounts.find((x) => x.id === accountId);
    return a ? (lang === "ar" ? a.nameAr : a.nameEn) : "—";
  };
  const what = row.catEn ? (lang === "ar" ? row.catAr : row.catEn) : B.stockBill;

  return (
    <>
      <PageHeader title={`${bill.code} · ${row.supplier}`} back={{ href: `/${lang}/finance/bills`, label: B.back }} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <section className="card card-pad">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted">{B.description}</dt>
                <dd className="auto-dir font-medium">{bill.description}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{B.category}</dt>
                <dd>{what}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{B.date}</dt>
                <dd className="num">{formatDate(bill.date, lang)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{B.dueDate}</dt>
                <dd className={`num ${balance > 0 && bill.dueDate < today ? "font-medium text-red-700" : ""}`}>{formatDate(bill.dueDate, lang)}</dd>
              </div>
              {bill.reference && (
                <div>
                  <dt className="text-xs text-muted">{B.reference}</dt>
                  <dd className="num" dir="ltr">
                    {bill.reference}
                  </dd>
                </div>
              )}
            </dl>
            <dl className="ms-auto mt-6 grid max-w-xs grid-cols-2 gap-y-1.5 text-sm">
              <dt className="text-muted">{B.amount}</dt>
              <dd className="num text-end">{kwd(bill.amountFils)}</dd>
              <dt className="text-muted">{B.paidSoFar}</dt>
              <dd className="num text-end">{kwd(paid)}</dd>
              <dt className="border-t border-line pt-1.5 font-semibold">{B.balance}</dt>
              <dd className="num border-t border-line pt-1.5 text-end font-semibold">{kwd(balance)}</dd>
            </dl>
          </section>

          <section className="card min-w-0">
            <h2 className="section-title border-b border-line px-4 py-3 sm:px-6">{B.payments}</h2>
            {payments.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted sm:px-6">{B.noPayments}</p>
            ) : (
              <div className="table-wrap">
                <table className="table min-w-[30rem]">
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="num whitespace-nowrap">{formatDate(p.date, lang)}</td>
                        <td>
                          {t.invoices.methods[p.method]} · {accountName(p.accountId)}
                        </td>
                        <td className="num text-end font-medium whitespace-nowrap">{kwd(p.amountFils)}</td>
                        <td>
                          <span className="flex justify-end">
                            {canManage && <RowDelete action={deleteBillPayment} hidden={{ lang, id: p.id }} labels={{ delete: B.deletePayment, confirm: `${B.deletePayment}?`, cancel: t.common.cancel, saving: t.common.saving }} />}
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
              <h2 className="section-title mb-4">{B.payTitle}</h2>
              {balance <= 0 ? (
                <p className="text-sm text-muted">{B.fullyPaid}</p>
              ) : (
                <ActionForm action={payBill} hidden={{ lang, billId: bill.id }} className="space-y-4" successMessage={B.paySaved}>
                  <Field label={B.payAmount} name="amount" required inputMode="decimal" dir="ltr" defaultValue={(balance / 1000).toFixed(3)} hint={`${B.balance}: ${kwd(balance)}`} />
                  <Field label={B.payDate} name="date" type="date" required defaultValue={today} />
                  <div>
                    <label htmlFor="f-method" className="label">
                      {t.invoices.method}
                    </label>
                    <select id="f-method" name="method" className="input" defaultValue="transfer">
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {t.invoices.methods[m]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <AccountSelect label={t.finance.bank.paidFrom} accounts={accounts.filter((a) => a.active)} lang={lang} auto={t.finance.bank.auto} />
                  <SubmitButton className="btn-primary w-full" pendingLabel={t.common.saving}>
                    {B.pay}
                  </SubmitButton>
                </ActionForm>
              )}
            </section>
            {payments.length === 0 && (
              <div className="flex justify-end">
                <RowDelete action={deleteBill} hidden={{ lang, id: bill.id }} labels={{ delete: B.delete, confirm: B.deleteConfirm, cancel: t.common.cancel, saving: t.common.saving }} />
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

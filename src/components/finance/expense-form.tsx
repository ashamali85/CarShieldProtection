import { PAYMENT_METHODS } from "@/lib/payment-methods";
import type { Dictionary, Locale } from "@/i18n";
import type { Expense, ExpenseCategory, GlAccount } from "@/db/schema";
import { AccountSelect } from "@/components/finance/account-select";
import { saveExpense } from "@/lib/actions/finance";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { PeriodFields } from "@/components/finance/period-fields";

export function ExpenseForm({
  lang,
  t,
  categories,
  accounts,
  today,
  expense,
  back,
}: {
  lang: Locale;
  t: Dictionary;
  categories: ExpenseCategory[];
  /** Money accounts the expense can be paid from. */
  accounts: GlAccount[];
  today: string;
  expense?: Expense;
  back?: string;
}) {
  const X = t.finance.expenses;
  const e = expense;
  const name = (c: ExpenseCategory) => (lang === "ar" ? c.nameAr : c.nameEn);
  return (
    <ActionForm action={saveExpense} hidden={{ lang, ...(e ? { id: e.id } : {}), ...(back ? { back } : {}) }} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={X.date} name="date" type="date" required defaultValue={e?.date ?? today} />
        <Field label={X.amount} name="amount" required inputMode="decimal" dir="ltr" placeholder="0.000" defaultValue={e ? (e.amountFils / 1000).toFixed(3) : ""} />
      </div>
      <div>
        <label htmlFor="f-categoryId" className="label">
          {X.category}
        </label>
        {e?.contractId && <p className="hint mb-1.5">{X.contractLocked}</p>}
        <select id="f-categoryId" name="categoryId" required defaultValue={e?.categoryId ?? ""} className="input" disabled={!!e?.contractId}>
          <option value="" disabled>
            —
          </option>
          {categories
            .filter((c) => (c.kind === "inventory" ? c.id === e?.categoryId : c.active || c.id === e?.categoryId))
            .map((c) => (
              <option key={c.id} value={c.id}>
                {name(c)}
              </option>
            ))}
        </select>
        {e?.contractId && <input type="hidden" name="categoryId" value={e.categoryId} />}
      </div>
      <Field label={X.description} name="description" required defaultValue={e?.description} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="f-method" className="label">
            {X.method}
          </label>
          <select id="f-method" name="method" defaultValue={e?.method ?? "cash"} className="input">
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {t.invoices.methods[m]}
              </option>
            ))}
          </select>
        </div>
        <Field label={X.vendor} name="vendor" defaultValue={e?.vendor ?? ""} optionalLabel={t.common.optional} />
      </div>
      {!e && (
        <div>
          <label htmlFor="f-payWhen" className="label">
            {t.finance.bills.payWhen}
          </label>
          <select id="f-payWhen" name="payWhen" className="input" defaultValue="now">
            <option value="now">{t.finance.bills.paidNow}</option>
            <option value="later">{t.finance.bills.payLater}</option>
          </select>
          <p className="hint">{t.finance.bills.payLaterHint}</p>
        </div>
      )}
      {!e && <Field label={t.finance.bills.dueDate} name="dueDate" type="date" optionalLabel={t.common.optional} />}
      <AccountSelect label={t.finance.bank.paidFrom} hint={t.finance.bank.accountHint} accounts={accounts} lang={lang} defaultValue={e?.accountId} auto={t.finance.bank.auto} />
      <Field label={X.reference} name="reference" dir="ltr" defaultValue={e?.reference ?? ""} optionalLabel={t.common.optional} />
      {!e?.contractId && <PeriodFields from={e?.periodFrom} to={e?.periodTo} labels={{ period: X.period, hint: X.periodHint, from: X.periodFrom, to: X.periodTo }} />}
      <div className="flex gap-2">
        <SubmitButton className={e ? "btn-primary" : "btn-primary w-full"} pendingLabel={t.common.saving}>
          {e ? t.common.save : X.add}
        </SubmitButton>
        {e && back && (
          <a href={back} className="btn-secondary">
            {t.common.cancel}
          </a>
        )}
      </div>
    </ActionForm>
  );
}

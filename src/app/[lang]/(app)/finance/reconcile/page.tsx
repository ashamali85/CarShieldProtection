import { Suspense } from "react";
import Link from "next/link";
import { and, asc, desc, eq, lte, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { pageContext, first } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { UUID_RE } from "@/lib/actions/helpers";
import { moneyAccounts } from "@/lib/posting";
import { deleteReconciliation, saveReconciliation } from "@/lib/actions/accounting";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/ui";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { RowDelete } from "@/components/finance/row-delete";

export default function Page(props: PageProps<"/[lang]/finance/reconcile">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Reconcile {...props} />
    </Suspense>
  );
}

async function Reconcile({ params, searchParams }: PageProps<"/[lang]/finance/reconcile">) {
  const { lang, t } = await pageContext(params, { perm: "finance.accounting" });
  const X = t.finance.reconcile;
  const today = todayKuwait();
  const sp = await searchParams;
  const accountId = first(sp.account);
  const db = await getDb();
  const accounts = await moneyAccounts(db);
  const account = UUID_RE.test(accountId) ? accounts.find((a) => a.id === accountId) : undefined;
  const money = (f: number) => formatMoney(f, lang);
  const signed = (f: number) => (f < 0 ? `−${money(-f)}` : money(f));

  const open = account
    ? await db
        .select({ id: schema.journalLines.id, date: schema.journalEntries.date, code: schema.journalEntries.code, memo: schema.journalEntries.memo, debit: schema.journalLines.debitFils, credit: schema.journalLines.creditFils })
        .from(schema.journalLines)
        .innerJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.journalLines.entryId))
        .where(and(eq(schema.journalLines.accountId, account.id), lte(schema.journalEntries.date, today), sql`not exists (select 1 from reconciled_lines r where r.line_id = ${schema.journalLines.id})`))
        .orderBy(asc(schema.journalEntries.date), asc(schema.journalEntries.code))
    : [];
  const [sums] = account
    ? await db
        .select({
          books: sql<string>`coalesce(sum(${schema.journalLines.debitFils} - ${schema.journalLines.creditFils}), 0)`,
          confirmed: sql<string>`coalesce(sum(case when exists (select 1 from reconciled_lines r where r.line_id = ${schema.journalLines.id}) then ${schema.journalLines.debitFils} - ${schema.journalLines.creditFils} else 0 end), 0)`,
        })
        .from(schema.journalLines)
        .innerJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.journalLines.entryId))
        .where(and(eq(schema.journalLines.accountId, account.id), lte(schema.journalEntries.date, today)))
    : [{ books: "0", confirmed: "0" }];
  const history = account
    ? await db
        .select({
          r: schema.reconciliations,
          // Table names are written out: inside a sub-query a bare "id" would mean the inner table's.
          lines: sql<string>`(select count(*) from reconciled_lines x where x.reconciliation_id = reconciliations.id)`,
          // Everything confirmed up to and including this statement.
          confirmed: sql<string>`(select coalesce(sum(l.debit_fils - l.credit_fils), 0) from reconciled_lines x join journal_lines l on l.id = x.line_id join reconciliations r2 on r2.id = x.reconciliation_id where r2.account_id = reconciliations.account_id and (r2.statement_date, r2.created_at) <= (reconciliations.statement_date, reconciliations.created_at))`,
        })
        .from(schema.reconciliations)
        .where(eq(schema.reconciliations.accountId, account.id))
        .orderBy(desc(schema.reconciliations.statementDate), desc(schema.reconciliations.createdAt))
    : [];
  const del = { delete: X.delete, confirm: t.finance.bills.deleteConfirm, cancel: t.common.cancel, saving: t.common.saving };

  return (
    <>
      <PageHeader title={X.title} subtitle={X.subtitle} />
      <nav aria-label={X.account} className="mb-4 flex flex-wrap gap-2">
        {accounts.map((a) => (
          <Link key={a.id} href={`/${lang}/finance/reconcile?account=${a.id}`} aria-current={a.id === account?.id ? "page" : undefined} className={a.id === account?.id ? "btn-primary" : "btn-secondary"}>
            {lang === "ar" ? a.nameAr : a.nameEn}
          </Link>
        ))}
      </nav>
      {!account ? (
        <section className="card">
          <EmptyState icon="revenue" message={X.choose} />
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <section className="card card-pad min-w-0 lg:col-span-2">
            <dl className="mb-4 grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-muted">{X.booksBalance}</dt>
                <dd className="num text-lg font-semibold">{signed(Number(sums.books))}</dd>
              </div>
              <div>
                <dt className="text-muted">{X.confirmed}</dt>
                <dd className="num text-lg font-semibold">{signed(Number(sums.confirmed))}</dd>
              </div>
            </dl>
            <ActionForm action={saveReconciliation} hidden={{ lang, accountId: account.id }} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={X.statementDate} name="statementDate" type="date" required defaultValue={today} max={today} />
                <Field label={X.statementBalance} name="statementBalance" required inputMode="decimal" dir="ltr" placeholder="0.000" />
              </div>
              <h2 className="section-title">{X.lines}</h2>
              {open.length === 0 ? (
                <p className="text-sm text-muted">{X.none}</p>
              ) : (
                <div className="table-wrap">
                  <table className="table min-w-[34rem]">
                    <thead>
                      <tr>
                        <th className="w-10" />
                        <th>{X.date}</th>
                        <th>{X.what}</th>
                        <th className="text-end">{X.in}</th>
                        <th className="text-end">{X.out}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {open.map((l) => (
                        <tr key={l.id}>
                          <td>
                            <input type="checkbox" name="line" value={l.id} id={`l-${l.id}`} className="size-5" />
                          </td>
                          <td className="num whitespace-nowrap">
                            <label htmlFor={`l-${l.id}`}>{formatDate(l.date, lang)}</label>
                          </td>
                          <td className="auto-dir text-sm">
                            {l.memo} <span className="num text-muted">· {l.code}</span>
                          </td>
                          <td className="num text-end whitespace-nowrap">{l.debit ? money(l.debit) : ""}</td>
                          <td className="num text-end whitespace-nowrap">{l.credit ? money(l.credit) : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="hint">{X.explain}</p>
              <SubmitButton className="btn-primary" pendingLabel={t.common.saving}>
                {X.save}
              </SubmitButton>
            </ActionForm>
          </section>
          <section className="card min-w-0 content-start">
            <h2 className="section-title border-b border-line px-4 py-3.5 sm:px-6">{X.history}</h2>
            {history.length === 0 ? (
              <p className="px-4 py-6 text-sm text-muted sm:px-6">{t.finance.assets.none}</p>
            ) : (
              <ul className="divide-y divide-line">
                {history.map(({ r, lines, confirmed }) => {
                  const diff = r.statementBalanceFils - Number(confirmed);
                  return (
                    <li key={r.id} className="px-4 py-3 text-sm sm:px-6">
                      <p className="font-medium">
                        <span className="num">{formatDate(r.statementDate, lang)}</span> · <span className="num">{signed(r.statementBalanceFils)}</span>
                      </p>
                      <p className="text-muted">
                        {X.lineCount}: <span className="num">{lines}</span>
                      </p>
                      <p className={diff === 0 ? "text-emerald-700" : "text-red-700"}>{diff === 0 ? X.matched : `${X.difference}: ${signed(diff)}`}</p>
                      <RowDelete action={deleteReconciliation} hidden={{ lang, id: r.id }} labels={del} />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </>
  );
}

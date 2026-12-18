import { Suspense } from "react";
import Link from "next/link";
import { eq, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { ageBy } from "@/lib/aging";
import { accountBalances } from "@/lib/ledger";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { AgingTable } from "@/components/finance/aging-table";

export default function Page(props: PageProps<"/[lang]/finance/receivables">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Receivables {...props} />
    </Suspense>
  );
}

/** Kuwait is UTC+3 all year. */
const kuwaitDay = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);

async function Receivables({ params }: PageProps<"/[lang]/finance/receivables">) {
  const { lang, t } = await pageContext(params, { perm: "finance.view" });
  const R = t.finance.reports;
  const B = t.finance.bills;
  const today = todayKuwait();
  const db = await getDb();
  const paid = db
    .select({ invoiceId: schema.payments.invoiceId, amount: sql<string>`sum(${schema.payments.amountFils})`.as("amount") })
    .from(schema.payments)
    .groupBy(schema.payments.invoiceId)
    .as("paid");
  const rows = (
    await db
      .select({ id: schema.invoices.id, code: schema.invoices.code, total: schema.invoices.totalFils, issuedAt: schema.invoices.issuedAt, paid: paid.amount, customerId: schema.customers.id, customer: schema.customers.name })
      .from(schema.invoices)
      .innerJoin(schema.jobs, eq(schema.jobs.id, schema.invoices.jobId))
      .innerJoin(schema.customers, eq(schema.customers.id, schema.jobs.customerId))
      .leftJoin(paid, eq(paid.invoiceId, schema.invoices.id))
      .where(ne(schema.invoices.status, "void"))
  )
    .map((r) => ({ ...r, due: kuwaitDay(r.issuedAt), balance: r.total - Number(r.paid ?? 0) }))
    .filter((r) => r.balance > 0)
    .sort((a, b) => a.due.localeCompare(b.due));
  // Invoices are due the day they are issued.
  const aging = ageBy(rows, today, (r) => ({ key: r.customerId, name: r.customer, due: r.due, balance: r.balance }));
  const books = (await accountBalances(db, { to: today })).find((a) => a.systemKey === "receivable")?.balance ?? 0;
  const money = (f: number) => formatMoney(f, lang);
  const match = books === aging.total.total;

  return (
    <>
      <PageHeader title={R.arTitle} subtitle={R.arSubtitle} actions={<PrintButton label={t.common.print} />} />
      {rows.length === 0 ? (
        <section className="card">
          <EmptyState icon="due" message={R.arEmpty} />
        </section>
      ) : (
        <>
          <section className="card">
            <AgingTable rows={aging.rows} total={aging.total} nameLabel={R.customer} labels={{ notDue: B.notDue, d30: B.d30, d60: B.d60, d90: B.d90, d90plus: B.d90plus, total: B.total }} money={money} />
          </section>
          <section className="card mt-6">
            <div className="table-wrap">
              <table className="table min-w-[32rem]">
                <thead>
                  <tr>
                    <th>{R.invoice}</th>
                    <th>{R.customer}</th>
                    <th>{R.due}</th>
                    <th className="text-end">{R.balance}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <Link href={`/${lang}/invoices/${r.id}`} className="link num">
                          {r.code}
                        </Link>
                      </td>
                      <td className="auto-dir">{r.customer}</td>
                      <td className="num whitespace-nowrap">{formatDate(r.due, lang)}</td>
                      <td className="num text-end font-medium whitespace-nowrap">{money(r.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      <p role="status" className={`mt-4 rounded-lg border px-3 py-2 text-sm font-medium ${match ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
        {R.arBooks}: <span className="num">{money(books)}</span> · {match ? R.arMatch : R.arOff.replace("{amount}", money(Math.abs(books - aging.total.total)))}
      </p>
    </>
  );
}

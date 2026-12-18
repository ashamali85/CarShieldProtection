import { Suspense } from "react";
import Link from "next/link";
import { asc, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { first, pageContext } from "@/lib/page";
import { addDays, todayKuwait } from "@/lib/dates";
import { can } from "@/lib/auth";
import { ageBy } from "@/lib/aging";
import { saveBill } from "@/lib/actions/bills";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { EmptyState, PageHeader, PageSkeleton, Stat } from "@/components/ui";
import { AgingTable } from "@/components/finance/aging-table";

export default function BillsPage(props: PageProps<"/[lang]/finance/bills">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Bills {...props} />
    </Suspense>
  );
}

async function Bills({ params, searchParams }: PageProps<"/[lang]/finance/bills">) {
  const { lang, t, user } = await pageContext(params, { perm: "finance.view" });
  const canManage = can(user, "finance.manage");
  const B = t.finance.bills;
  const today = todayKuwait();
  const show = first((await searchParams).show) === "all" ? "all" : "open";
  const db = await getDb();
  const [rows, categories, suppliers] = await Promise.all([
    db
      .select({
        bill: schema.bills,
        supplier: schema.suppliers.name,
        paid: sql<string>`(select coalesce(sum(p.amount_fils), 0) from bill_payments p where p.bill_id = ${schema.bills.id})`,
      })
      .from(schema.bills)
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.bills.supplierId))
      .orderBy(asc(schema.bills.dueDate), desc(schema.bills.createdAt)),
    db.select().from(schema.expenseCategories).orderBy(asc(schema.expenseCategories.sortOrder), asc(schema.expenseCategories.nameEn)),
    db.select({ name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.active, true)).orderBy(asc(schema.suppliers.name)),
  ]);
  const bills = rows.map((r) => ({ ...r.bill, supplier: r.supplier, paid: Number(r.paid), balance: r.bill.amountFils - Number(r.paid) }));
  const open = bills.filter((b) => b.balance > 0);
  const kwd = (f: number) => formatMoney(f, lang);
  const aging = ageBy(open, today, (b) => ({ key: b.supplierId, name: b.supplier, due: b.dueDate, balance: b.balance }));
  const weekEnd = addDays(today, 7);
  const dueWeek = open.filter((b) => b.dueDate >= today && b.dueDate <= weekEnd).reduce((n, b) => n + b.balance, 0);
  const overdue = open.filter((b) => b.dueDate < today).reduce((n, b) => n + b.balance, 0);
  const list = show === "all" ? [...bills].sort((a, b) => (a.date < b.date ? 1 : -1)) : open;
  // Only categories that already know their ledger account can take a bill.
  const usable = categories.filter((c) => c.active && c.accountId);
  const base = `/${lang}/finance/bills`;

  return (
    <>
      <PageHeader title={B.title} subtitle={B.subtitle} />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label={B.owed} value={kwd(aging.total.total)} />
        <Stat label={B.dueWeek} value={kwd(dueWeek)} />
        <Stat label={B.overdue} value={<span className={overdue > 0 ? "text-red-700" : ""}>{kwd(overdue)}</span>} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <section className="card min-w-0">
            <h2 className="section-title border-b border-line px-4 py-3 sm:px-6">{B.agingTitle}</h2>
            {aging.rows.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted sm:px-6">{B.noneOwed}</p>
            ) : (
              <AgingTable rows={aging.rows} total={aging.total} nameLabel={B.supplier} labels={{ notDue: B.notDue, d30: B.d30, d60: B.d60, d90: B.d90, d90plus: B.d90plus, total: B.total }} money={kwd} />
            )}
          </section>

          <section className="card min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-6">
              <h2 className="section-title">{B.listTitle}</h2>
              <div className="flex gap-3 text-sm">
                <Link href={base} className={show === "open" ? "font-semibold" : "link"} scroll={false}>
                  {B.open}
                </Link>
                <Link href={`${base}?show=all`} className={show === "all" ? "font-semibold" : "link"} scroll={false}>
                  {B.all}
                </Link>
              </div>
            </div>
            {list.length === 0 ? (
              <EmptyState icon="due" message={show === "all" ? B.none : B.noneOwed} />
            ) : (
              <div className="table-wrap">
                <table className="table min-w-[44rem]">
                  <thead>
                    <tr>
                      <th>{B.bill}</th>
                      <th>{B.supplier}</th>
                      <th>{B.due}</th>
                      <th className="text-end">{B.amount}</th>
                      <th className="text-end">{B.paidSoFar}</th>
                      <th className="text-end">{B.balance}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <Link href={`${base}/${b.id}`} className="link num">
                            <bdi>{b.code}</bdi>
                          </Link>
                          <span className="auto-dir block text-xs text-muted">{b.description}</span>
                        </td>
                        <td className="auto-dir">{b.supplier}</td>
                        <td className={`num whitespace-nowrap ${b.balance > 0 && b.dueDate < today ? "font-medium text-red-700" : ""}`}>{formatDate(b.dueDate, lang)}</td>
                        <td className="num text-end whitespace-nowrap">{kwd(b.amountFils)}</td>
                        <td className="num text-end whitespace-nowrap">{b.paid ? kwd(b.paid) : ""}</td>
                        <td className="num text-end font-medium whitespace-nowrap">{b.balance > 0 ? kwd(b.balance) : <span className="badge bg-emerald-50 text-emerald-700">{B.paid}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {canManage && (
          <section className="card card-pad content-start">
            <h2 className="section-title mb-4">{B.addTitle}</h2>
            <ActionForm action={saveBill} hidden={{ lang }} className="space-y-4" successMessage={B.added}>
              <Field label={B.supplier} name="supplier" required list="supplier-names" hint={B.supplierHint} autoComplete="off" />
              <datalist id="supplier-names">
                {suppliers.map((s) => (
                  <option key={s.name} value={s.name} />
                ))}
              </datalist>
              <div>
                <label htmlFor="f-categoryId" className="label">
                  {B.category}
                </label>
                <select id="f-categoryId" name="categoryId" className="input" required defaultValue="">
                  <option value="" disabled>
                    —
                  </option>
                  {usable.map((c) => (
                    <option key={c.id} value={c.id}>
                      {lang === "ar" ? c.nameAr : c.nameEn}
                    </option>
                  ))}
                </select>
              </div>
              <Field label={B.description} name="description" required />
              <Field label={B.amount} name="amount" required inputMode="decimal" dir="ltr" placeholder="0.000" />
              <div className="grid grid-cols-2 gap-3">
                <Field label={B.date} name="date" type="date" required defaultValue={today} />
                <Field label={B.dueDate} name="dueDate" type="date" required defaultValue={addDays(today, 30)} />
              </div>
              <Field label={B.reference} name="reference" dir="ltr" optionalLabel={t.common.optional} />
              <SubmitButton className="btn-primary w-full" pendingLabel={t.common.saving}>
                {B.add}
              </SubmitButton>
            </ActionForm>
          </section>
        )}
      </div>
    </>
  );
}

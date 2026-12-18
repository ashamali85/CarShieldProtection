import { PAYMENT_METHODS } from "@/lib/payment-methods";
import { Suspense } from "react";
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb, schema } from "@/db";
import { formatDate, formatDateTime, formatMoney, formatQty } from "@/i18n";
import { pageContext } from "@/lib/page";
import { UUID_RE } from "@/lib/actions/helpers";
import {
  adjustStock,
  deleteInventoryItem,
  receiveStock,
  restoreInventoryItem,
} from "@/lib/actions/inventory";
import { RowDelete } from "@/components/finance/row-delete";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { DefinitionList, PageHeader, PageSkeleton } from "@/components/ui";
import { StockLevel } from "@/components/inventory-form";
import { can } from "@/lib/auth";
import { moneyAccounts } from "@/lib/posting";
import { AccountSelect } from "@/components/finance/account-select";

export default function InventoryItemPage(
  props: PageProps<"/[lang]/inventory/[id]">,
) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ItemDetail {...props} />
    </Suspense>
  );
}

async function ItemDetail({ params }: PageProps<"/[lang]/inventory/[id]">) {
  const { lang, t, user } = await pageContext(params, {
    perm: "inventory.view",
  });
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const canManage = can(user, "inventory.manage");
  const canEditServices = can(user, "services.manage");
  const db = await getDb();
  const moneyAccountList = can(user, "inventory.receive") ? await moneyAccounts(db, { activeOnly: true }) : [];
  const stockExpenses = can(user, "inventory.receive")
    ? await db
        .select({ id: schema.expenses.id, date: schema.expenses.date, vendor: schema.expenses.vendor, description: schema.expenses.description, amountFils: schema.expenses.amountFils })
        .from(schema.expenses)
        .innerJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.expenses.categoryId))
        .where(eq(schema.expenseCategories.kind, "inventory"))
        .orderBy(desc(schema.expenses.date))
        .limit(50)
    : [];

  const [item] = await db
    .select()
    .from(schema.inventoryItems)
    .where(eq(schema.inventoryItems.id, id))
    .limit(1);
  if (!item) notFound();

  const [usedIn, history] = await Promise.all([
    db
      .select({
        serviceId: schema.services.id,
        nameEn: schema.services.nameEn,
        nameAr: schema.services.nameAr,
        quantityMilli: schema.serviceMaterials.quantityMilli,
      })
      .from(schema.serviceMaterials)
      .innerJoin(
        schema.services,
        eq(schema.serviceMaterials.serviceId, schema.services.id),
      )
      .where(eq(schema.serviceMaterials.itemId, id))
      .orderBy(schema.services.nameEn),
    db
      .select({
        m: schema.inventoryMovements,
        by: schema.users.name,
        jobCode: schema.jobs.code,
      })
      .from(schema.inventoryMovements)
      .leftJoin(
        schema.users,
        eq(schema.inventoryMovements.userId, schema.users.id),
      )
      .leftJoin(
        schema.jobs,
        eq(schema.inventoryMovements.jobId, schema.jobs.id),
      )
      .where(eq(schema.inventoryMovements.itemId, id))
      .orderBy(desc(schema.inventoryMovements.createdAt))
      .limit(100),
  ]);

  const name = lang === "ar" ? item.nameAr : item.nameEn;
  const unit = t.inventory.units[item.unit];
  const deleted = !!item.deletedAt;
  const isAdmin = canManage && !deleted;
  const I = t.inventory;
  const deleteLabels = {
    delete: I.delete,
    confirm: (item.onHandMilli !== 0 ? I.deleteWriteOff : I.deleteConfirm)
      .replace("{name}", name)
      .replace("{qty}", `${formatQty(item.onHandMilli, lang)} ${unit}`),
    cancel: t.common.cancel,
    saving: t.common.saving,
  };

  return (
    <>
      <PageHeader
        title={name}
        subtitle={
          [
            item.brand,
            item.model,
            item.tintPercent != null
              ? `${t.inventory.tintPercent.replace(/\s*\(%\)/, "")} ${item.tintPercent}%`
              : null,
            item.sku,
          ].some(Boolean) ? (
            <span className="flex flex-wrap gap-x-2">
              {[item.brand, item.model].filter(Boolean).map((v) => (
                <bdi key={v}>{v}</bdi>
              ))}
              {item.tintPercent != null && (
                <span className="badge bg-slate-100 text-slate-700">{`${t.inventory.tintPercent.replace(/\s*\(%\)/, "")} ${item.tintPercent}%`}</span>
              )}
              {item.sku && (
                <span className="num" dir="ltr">
                  {item.sku}
                </span>
              )}
            </span>
          ) : undefined
        }
        back={{ href: `/${lang}/inventory`, label: t.inventory.title }}
        actions={
          isAdmin && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Link
                href={`/${lang}/inventory/${id}/edit`}
                className="btn-secondary"
              >
                {t.common.edit}
              </Link>
              <RowDelete
                action={deleteInventoryItem}
                hidden={{ lang, id }}
                labels={deleteLabels}
              />
            </div>
          )
        }
      />

      {deleted && (
        <div
          role="status"
          className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <p>
            {I.deletedBanner.replace(
              "{date}",
              formatDate(item.deletedAt, lang),
            )}
          </p>
          {canManage && (
            <ActionForm action={restoreInventoryItem} hidden={{ lang, id }}>
              <SubmitButton
                className="btn-secondary"
                pendingLabel={t.common.saving}
              >
                {I.restore}
              </SubmitButton>
            </ActionForm>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="grid min-w-0 content-start gap-6 [&>*]:min-w-0 lg:col-span-2">
          <section className="card card-pad">
            <DefinitionList
              items={[
                {
                  label: t.inventory.onHand,
                  value: (
                    <StockLevel
                      onHand={item.onHandMilli}
                      reorder={item.reorderLevelMilli}
                      unit={item.unit}
                      lang={lang}
                      t={t}
                      format={formatQty}
                    />
                  ),
                },
                {
                  label: t.inventory.reorderLevel,
                  value: (
                    <span className="num">
                      {formatQty(item.reorderLevelMilli, lang)} {unit}
                    </span>
                  ),
                },
                {
                  label: t.inventory.unit,
                  value: t.inventory.unitNames[item.unit],
                },
                {
                  label: t.inventory.unitCost.replace(/\s*\(.*\)/, ""),
                  value:
                    item.unitCostFils != null ? (
                      <span className="num">
                        {formatMoney(item.unitCostFils, lang)}
                      </span>
                    ) : (
                      t.common.none
                    ),
                },
              ]}
            />
          </section>

          <section className="card">
            <h2 className="section-title border-b border-line px-4 py-3 sm:px-6">
              {t.inventory.usedIn}
            </h2>
            {usedIn.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted sm:px-6">
                {t.inventory.notUsed}
              </p>
            ) : (
              <ul>
                {usedIn.map((s) => (
                  <li
                    key={s.serviceId}
                    className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 text-sm last:border-b-0 sm:px-6"
                  >
                    {canEditServices ? (
                      <Link
                        href={`/${lang}/services/${s.serviceId}`}
                        className="link"
                      >
                        {lang === "ar" ? s.nameAr : s.nameEn}
                      </Link>
                    ) : (
                      <span>{lang === "ar" ? s.nameAr : s.nameEn}</span>
                    )}
                    <span className="num text-muted">
                      {formatQty(s.quantityMilli, lang)} {unit}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card">
            <h2 className="section-title border-b border-line px-4 py-3 sm:px-6">
              {t.inventory.history}
            </h2>
            {history.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted sm:px-6">
                {t.inventory.noHistory}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t.common.date}</th>
                      <th>{t.inventory.type}</th>
                      <th className="text-end">{t.inventory.change}</th>
                      <th>{t.inventory.by}</th>
                      {isAdmin && (
                        <th className="text-end">{t.common.actions}</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {history.map(({ m, by, jobCode }) => (
                      <tr key={m.id}>
                        <td className="whitespace-nowrap text-muted">
                          {formatDateTime(m.createdAt, lang)}
                        </td>
                        <td>
                          {t.inventory.reasons[m.reason]}
                          {m.jobId && jobCode != null && (
                            <>
                              {" "}
                              <Link
                                href={`/${lang}/jobs/${m.jobId}`}
                                className="link num"
                              >
                                <bdi>{jobCode}</bdi>
                              </Link>
                            </>
                          )}
                          {m.note && (
                            <span className="block text-xs text-muted">
                              {m.note}
                            </span>
                          )}
                        </td>
                        <td
                          className={`num text-end font-medium ${m.deltaMilli < 0 ? "text-red-700" : "text-emerald-700"}`}
                          dir="ltr"
                        >
                          {m.deltaMilli > 0 ? "+" : "−"}
                          {formatQty(Math.abs(m.deltaMilli), lang)}
                        </td>
                        <td className="text-muted">{by ?? t.common.none}</td>
                        {isAdmin && (
                          <td className="text-end">
                            {(m.reason === "restock" ||
                              m.reason === "adjustment") && (
                              <Link
                                href={`/${lang}/inventory/movements/${m.id}`}
                                className="btn-ghost min-h-8 px-2 text-xs"
                              >
                                {t.common.edit}
                              </Link>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <aside className="grid min-w-0 content-start gap-6 [&>*]:min-w-0">
          {can(user, "inventory.receive") && !deleted && (
            <section className="card card-pad">
              <h2 className="section-title">{t.inventory.receive}</h2>
              <p className="mb-4 text-sm text-muted">
                {t.inventory.receiveHint}
              </p>
              <ActionForm
                action={receiveStock}
                hidden={{ lang, itemId: id }}
                className="space-y-4"
              >
                <Field
                  label={`${t.inventory.quantity} (${unit})`}
                  name="quantity"
                  required
                  inputMode="decimal"
                  dir="ltr"
                />
                <Field
                  label={t.inventory.totalCost}
                  name="totalCost"
                  required
                  inputMode="decimal"
                  dir="ltr"
                  placeholder="0.000"
                  hint={t.finance.stock.costRequired}
                />
                <div className="grid grid-cols-2 gap-3">
                  <Field
                    label={t.inventory.supplier}
                    name="supplier"
                    optionalLabel={t.common.optional}
                  />
                  <div>
                    <label htmlFor="f-paidWith" className="label">
                      {t.inventory.paidWith}
                    </label>
                    <select
                      id="f-paidWith"
                      name="paidWith"
                      className="input"
                      defaultValue="cash"
                    >
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {t.invoices.methods[m]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="f-payWhen" className="label">
                    {t.finance.stock.payWhen}
                  </label>
                  <select id="f-payWhen" name="payWhen" className="input" defaultValue="now">
                    <option value="now">{t.finance.stock.paidNow}</option>
                    <option value="later">{t.finance.stock.payLater}</option>
                    {stockExpenses.length > 0 && <option value="expense">{t.finance.stock.throughExpense}</option>}
                  </select>
                  <p className="hint">{t.finance.stock.payHint}</p>
                </div>
                <AccountSelect label={t.finance.bank.paidFrom} accounts={moneyAccountList} lang={lang} auto={t.finance.bank.auto} />
                <Field label={t.finance.stock.dueDate} name="dueDate" type="date" optionalLabel={t.common.optional} />
                {stockExpenses.length > 0 && (
                  <div>
                    <label htmlFor="f-expenseId" className="label">
                      {t.finance.stock.expense}
                    </label>
                    <select id="f-expenseId" name="expenseId" className="input" defaultValue="">
                      <option value="">—</option>
                      {stockExpenses.map((x) => (
                        <option key={x.id} value={x.id}>
                          {formatDate(x.date, lang)} · {x.vendor ?? x.description} · {formatMoney(x.amountFils, lang)}
                        </option>
                      ))}
                    </select>
                    <p className="hint">{t.finance.stock.expenseHint}</p>
                  </div>
                )}
                <Field
                  label={t.inventory.note}
                  name="note"
                  optionalLabel={t.common.optional}
                />
                <SubmitButton
                  className="btn-primary w-full"
                  pendingLabel={t.common.saving}
                >
                  {t.inventory.receive}
                </SubmitButton>
              </ActionForm>
            </section>
          )}

          {isAdmin && (
            <section className="card card-pad">
              <h2 className="section-title">{t.inventory.adjust}</h2>
              <p className="mb-4 text-sm text-muted">
                {t.inventory.adjustHint}
              </p>
              <ActionForm
                action={adjustStock}
                hidden={{ lang, itemId: id }}
                className="space-y-4"
              >
                <Field
                  label={`${t.inventory.countedQty} (${unit})`}
                  name="counted"
                  required
                  inputMode="decimal"
                  dir="ltr"
                  defaultValue={String(item.onHandMilli / 1000)}
                />
                <div>
                  <label htmlFor="f-adjustReason" className="label">
                    {t.finance.stock.reason}
                  </label>
                  <select id="f-adjustReason" name="adjustReason" className="input" defaultValue="count">
                    {(["count", "wastage", "loss", "damage"] as const).map((r) => (
                      <option key={r} value={r}>
                        {t.finance.stock.reasons[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <Field
                  label={t.inventory.note}
                  name="note"
                  optionalLabel={t.common.optional}
                />
                <SubmitButton
                  className="btn-secondary w-full"
                  pendingLabel={t.common.saving}
                >
                  {t.inventory.adjust}
                </SubmitButton>
              </ActionForm>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

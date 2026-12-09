import { Suspense } from "react";
import Link from "next/link";
import { and, eq, ilike, isNull, lte, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatMoney, formatQty } from "@/i18n";
import { first, pageContext } from "@/lib/page";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/ui";
import { StockLevel } from "@/components/inventory-form";
import { can } from "@/lib/auth";
import { likeAny } from "@/lib/actions/helpers";
import { deleteInventoryItem } from "@/lib/actions/inventory";
import { RowDelete } from "@/components/finance/row-delete";
import { InventoryTabs } from "@/components/area-tabs";

export default function InventoryPage(props: PageProps<"/[lang]/inventory">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Inventory {...props} />
    </Suspense>
  );
}

async function Inventory({
  params,
  searchParams,
}: PageProps<"/[lang]/inventory">) {
  const { lang, t, user } = await pageContext(params, {
    perm: "inventory.view",
  });
  const sp = await searchParams;
  const q = first(sp.q);
  const lowOnly = first(sp.filter) === "low";
  const isAdmin = can(user, "inventory.manage");
  const db = await getDb();
  const like = likeAny(q);

  const rows = await db
    .select({
      item: schema.inventoryItems,
      services: sql<number>`(select count(*)::int from "service_materials" sm where sm."item_id" = "inventory_items"."id")`,
    })
    .from(schema.inventoryItems)
    .where(
      and(
        // Deleted items keep their history but leave the list.
        isNull(schema.inventoryItems.deletedAt),
        q
          ? or(
              ilike(schema.inventoryItems.nameEn, like),
              ilike(schema.inventoryItems.nameAr, like),
              ilike(schema.inventoryItems.sku, like),
              ilike(schema.inventoryItems.brand, like),
              ilike(schema.inventoryItems.model, like),
            )
          : undefined,
        lowOnly
          ? and(
              eq(schema.inventoryItems.active, true),
              lte(
                schema.inventoryItems.onHandMilli,
                schema.inventoryItems.reorderLevelMilli,
              ),
            )
          : undefined,
      ),
    )
    .orderBy(schema.inventoryItems.nameEn);

  return (
    <>
      <PageHeader
        title={t.inventory.title}
        actions={
          isAdmin && (
            <Link href={`/${lang}/inventory/new`} className="btn-primary">
              {t.inventory.new}
            </Link>
          )
        }
      />
      <InventoryTabs lang={lang} t={t} current="items" />
      <form
        className="mb-4 mt-4 flex flex-wrap items-center gap-2"
        role="search"
      >
        <label htmlFor="q" className="sr-only">
          {t.common.search}
        </label>
        <input
          id="q"
          name="q"
          defaultValue={q}
          placeholder={t.inventory.searchPlaceholder}
          className="input max-w-xs"
        />
        <label className="flex min-h-10 items-center gap-2 px-1 text-sm">
          <input
            type="checkbox"
            name="filter"
            value="low"
            defaultChecked={lowOnly}
            className="size-4 accent-brand-600"
          />
          {t.inventory.lowOnly}
        </label>
        <button type="submit" className="btn-secondary">
          {t.common.search}
        </button>
      </form>
      <div className="card">
        {rows.length === 0 ? (
          <EmptyState
            message={q || lowOnly ? t.inventory.emptySearch : t.inventory.empty}
            action={
              !q &&
              !lowOnly &&
              isAdmin && (
                <Link href={`/${lang}/inventory/new`} className="btn-primary">
                  {t.inventory.new}
                </Link>
              )
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table [&_td]:px-3 [&_th]:px-3 [&_th]:whitespace-nowrap">
              <thead>
                <tr>
                  <th>{t.users.name}</th>
                  <th>{t.inventory.brandModel}</th>
                  <th title={t.inventory.tintPercent}>{t.inventory.colTint}</th>
                  <th title={t.inventory.sku}>{t.inventory.colSku}</th>
                  <th>{t.inventory.onHand}</th>
                  <th title={t.inventory.reorderLevel}>{t.inventory.colAlert}</th>
                  <th className="text-end" title={t.inventory.unitCost}>
                    {t.inventory.colCost}
                  </th>
                  <th title={t.inventory.usedIn}>{t.inventory.colServices}</th>
                  {isAdmin && <th className="text-end">{t.common.actions}</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ item: i, services }) => (
                  <tr key={i.id} className={i.active ? "" : "text-muted"}>
                    {/* Names stay on one line; the table scrolls sideways on narrow screens. */}
                    <td className="whitespace-nowrap">
                      <Link
                        href={`/${lang}/inventory/${i.id}`}
                        className="link"
                      >
                        {lang === "ar" ? i.nameAr : i.nameEn}
                      </Link>
                      {!i.active && (
                        <span className="badge ms-2 bg-slate-100 text-slate-600">
                          {t.common.inactive}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap">
                      <bdi>{i.brand ?? "—"}</bdi>
                      {i.model && (
                        <span className="block text-xs text-muted">
                          <bdi>{i.model}</bdi>
                        </span>
                      )}
                    </td>
                    <td className="num whitespace-nowrap">
                      {i.tintPercent != null ? `${i.tintPercent}%` : "—"}
                    </td>
                    <td className="num whitespace-nowrap text-muted" dir="ltr">
                      <span className="block text-start">{i.sku ?? "—"}</span>
                    </td>
                    <td className="whitespace-nowrap">
                      <StockLevel
                        onHand={i.onHandMilli}
                        reorder={i.reorderLevelMilli}
                        unit={i.unit}
                        lang={lang}
                        t={t}
                        format={formatQty}
                      />
                    </td>
                    <td className="num whitespace-nowrap text-muted">
                      {formatQty(i.reorderLevelMilli, lang)}{" "}
                      {t.inventory.units[i.unit]}
                    </td>
                    <td className="num whitespace-nowrap text-end">
                      {i.unitCostFils != null
                        ? formatMoney(i.unitCostFils, lang)
                        : "—"}
                    </td>
                    <td className="num">{services}</td>
                    {isAdmin && (
                      <td className="text-end">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            href={`/${lang}/inventory/${i.id}/edit`}
                            className="btn-ghost min-h-8 px-2 text-xs"
                          >
                            {t.common.edit}
                          </Link>
                          <RowDelete
                            action={deleteInventoryItem}
                            hidden={{ lang, id: i.id }}
                            labels={{
                              delete: t.inventory.delete,
                              confirm: (i.onHandMilli !== 0
                                ? t.inventory.deleteWriteOff
                                : t.inventory.deleteConfirm
                              )
                                .replace(
                                  "{name}",
                                  lang === "ar" ? i.nameAr : i.nameEn,
                                )
                                .replace(
                                  "{qty}",
                                  `${formatQty(i.onHandMilli, lang)} ${t.inventory.units[i.unit]}`,
                                ),
                              cancel: t.common.cancel,
                              saving: t.common.saving,
                            }}
                          />
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

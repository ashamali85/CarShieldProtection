import { Suspense } from "react";
import Link from "next/link";
import { getDb, schema } from "@/db";
import { formatMoney } from "@/i18n";
import { pageContext } from "@/lib/page";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/ui";
import { CatalogTabs } from "@/components/area-tabs";
import { can } from "@/lib/auth";
import { isNull } from "drizzle-orm";
import { deleteService } from "@/lib/actions/admin";
import { RowDelete } from "@/components/finance/row-delete";

export default function ServicesPage(props: PageProps<"/[lang]/services">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Services {...props} />
    </Suspense>
  );
}

async function Services({ params }: PageProps<"/[lang]/services">) {
  const { lang, t, user } = await pageContext(params, { perm: "services.view" });
  const isAdmin = can(user, "services.manage");
  const db = await getDb();
  // Deleted services stay out of the catalog (past jobs keep their own copy).
  const [rows, used] = await Promise.all([
    db.select().from(schema.services).where(isNull(schema.services.deletedAt)).orderBy(schema.services.category, schema.services.nameEn),
    db.selectDistinct({ id: schema.jobItems.serviceId }).from(schema.jobItems),
  ]);
  const usedIds = new Set(used.map((u) => u.id));

  return (
    <>
      <CatalogTabs lang={lang} t={t} current="services" showBrands={can(user, "catalog.manage")} />
      <PageHeader
        title={t.services.title}
        actions={
          isAdmin && (
            <Link href={`/${lang}/services/new`} className="btn-primary">
              {t.services.new}
            </Link>
          )
        }
      />
      <div className="card">
        {rows.length === 0 ? (
          <EmptyState message={t.services.empty} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t.users.name}</th>
                  <th>{t.services.category}</th>
                  <th className="text-end">{t.services.price.replace(/\s*\(.*\)/, "")}</th>
                  <th>{t.services.warranty.replace(/\s*\(.*\)/, "")}</th>
                  <th>{t.common.status}</th>
                  {isAdmin && (
                    <th>
                      <span className="sr-only">{t.common.actions}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className={s.active ? "" : "text-muted"}>
                    <td>
                      <span className="block font-medium">{lang === "ar" ? s.nameAr : s.nameEn}</span>
                      <span className="block text-xs text-muted" lang={lang === "ar" ? "en" : "ar"}>
                        {lang === "ar" ? s.nameEn : s.nameAr}
                      </span>
                    </td>
                    <td>
                      {t.services.categories[s.category]}
                      {!s.usesMaterial && <span className="badge ms-2 bg-slate-100 text-slate-600">{t.services.noMaterialShort}</span>}
                    </td>
                    <td className="num text-end whitespace-nowrap">
                      {s.priceOnJob ? <span className="text-sm text-muted">{t.services.priceOnJobShort}</span> : formatMoney(s.priceFils, lang)}
                    </td>
                    <td>{s.warrantyMonths > 0 ? `${s.warrantyMonths} ${t.common.months}` : t.services.noWarranty}</td>
                    <td>
                      <span className={`badge ${s.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
                        {s.active ? t.common.active : t.common.inactive}
                      </span>
                    </td>
                    {isAdmin && (
                      <td className="text-end">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          <Link href={`/${lang}/services/${s.id}`} className="btn-ghost min-h-8 px-2 text-xs">
                            {t.common.edit}
                          </Link>
                          <RowDelete
                            action={deleteService}
                            hidden={{ lang, id: s.id }}
                            labels={{
                              delete: t.services.delete,
                              confirm: (usedIds.has(s.id) ? t.services.deleteUsedConfirm : t.services.deleteConfirm).replace("{name}", lang === "ar" ? s.nameAr : s.nameEn),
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

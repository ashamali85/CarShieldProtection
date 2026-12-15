import type { Dictionary, Locale } from "@/i18n";
import { SERVICE_CATEGORIES } from "@/lib/service-categories";
import type { Service } from "@/db/schema";
import { saveService } from "@/lib/actions/admin";
import { ActionForm, Field, SubmitButton } from "./forms";

const CATEGORIES = SERVICE_CATEGORIES;

export function ServiceForm({ lang, t, service }: { lang: Locale; t: Dictionary; service?: Service }) {
  return (
    <ActionForm action={saveService} hidden={{ lang, ...(service ? { id: service.id } : {}) }} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t.services.nameEn} name="nameEn" required dir="ltr" defaultValue={service?.nameEn} />
        <Field label={t.services.nameAr} name="nameAr" required dir="rtl" lang="ar" defaultValue={service?.nameAr} />
        <div>
          <label htmlFor="f-category" className="label">
            {t.services.category}
          </label>
          <select id="f-category" name="category" className="input" defaultValue={service?.category ?? "ppf"}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t.services.categories[c]}
              </option>
            ))}
          </select>
        </div>
        {/* Fixed price, or priced on each job (then the price box is hidden). */}
        <fieldset className="group sm:col-span-2">
          <legend className="label">{t.services.pricing}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3 has-checked:border-brand-500 has-checked:bg-brand-50">
              <input type="radio" name="pricing" value="fixed" defaultChecked={!service?.priceOnJob} className="mt-0.5 accent-brand-600" />
              <span className="text-sm font-medium">{t.services.fixedPrice}</span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3 has-checked:border-brand-500 has-checked:bg-brand-50">
              <input type="radio" name="pricing" value="job" id="pricing-job" defaultChecked={!!service?.priceOnJob} className="mt-0.5 accent-brand-600" />
              <span className="text-sm">
                <span className="block font-medium">{t.services.priceOnJob}</span>
                <span className="block text-xs text-muted">{t.services.priceOnJobHint}</span>
              </span>
            </label>
          </div>
          <div className="mt-3 max-w-xs group-has-[#pricing-job:checked]:hidden">
            <Field
              label={t.services.price}
              name="price"
              inputMode="decimal"
              dir="ltr"
              placeholder="0.000"
              defaultValue={service && !service.priceOnJob ? (service.priceFils / 1000).toFixed(3) : ""}
            />
          </div>
        </fieldset>
        {/* Uses material (jobs must record it before quality check), or none at all. */}
        <fieldset className="sm:col-span-2">
          <legend className="label">{t.services.material}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3 has-checked:border-brand-500 has-checked:bg-brand-50">
              <input type="radio" name="material" value="uses" defaultChecked={service?.usesMaterial ?? true} className="mt-0.5 accent-brand-600" />
              <span className="text-sm">
                <span className="block font-medium">{t.services.usesMaterial}</span>
                <span className="block text-xs text-muted">{t.services.usesMaterialHint}</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3 has-checked:border-brand-500 has-checked:bg-brand-50">
              <input type="radio" name="material" value="none" defaultChecked={service ? !service.usesMaterial : false} className="mt-0.5 accent-brand-600" />
              <span className="text-sm">
                <span className="block font-medium">{t.services.noMaterial}</span>
                <span className="block text-xs text-muted">{t.services.noMaterialHint}</span>
              </span>
            </label>
          </div>
        </fieldset>
        <Field
          label={t.services.warranty}
          name="warrantyMonths"
          type="number"
          min={0}
          max={240}
          inputMode="numeric"
          defaultValue={service?.warrantyMonths ?? 0}
          hint={`0 = ${t.services.noWarranty}`}
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="active" defaultChecked={service?.active ?? true} className="size-4 accent-brand-600" />
        {t.common.active}
      </label>
      <div className="flex gap-2">
        <SubmitButton pendingLabel={t.common.saving}>{t.common.save}</SubmitButton>
        <a href={`/${lang}/services`} className="btn-secondary">
          {t.common.cancel}
        </a>
      </div>
    </ActionForm>
  );
}

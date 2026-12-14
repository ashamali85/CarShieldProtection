import type { GlAccount } from "@/db/schema";

/** A money-account picker. With `auto`, the first choice lets the payment method decide. */
export function AccountSelect({
  name = "accountId",
  id,
  label,
  hint,
  accounts,
  lang,
  defaultValue,
  auto,
  required,
}: {
  name?: string;
  id?: string;
  label: string;
  hint?: string;
  accounts: Pick<GlAccount, "id" | "code" | "nameEn" | "nameAr">[];
  lang: string;
  defaultValue?: string | null;
  /** Text of the "decide for me" choice; leave out to make the account compulsory. */
  auto?: string;
  required?: boolean;
}) {
  const fieldId = id ?? `f-${name}`;
  return (
    <div>
      <label htmlFor={fieldId} className="label">
        {label}
      </label>
      <select id={fieldId} name={name} className="input" defaultValue={defaultValue ?? ""} required={required}>
        {auto ? (
          <option value="">{auto}</option>
        ) : (
          <option value="" disabled>
            —
          </option>
        )}
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {lang === "ar" ? a.nameAr : a.nameEn}
          </option>
        ))}
      </select>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

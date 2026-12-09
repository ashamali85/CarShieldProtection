"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { BodyType } from "@/db/schema";
import { BODY_TYPES_BY_KIND, VEHICLE_KINDS, type VehicleKind } from "@/lib/vehicle-kinds";

export type PickerMake = { id: string; kind: VehicleKind; name: string; nameAr: string; models: number };
type PickerModel = { id: string; name: string; bodyType: BodyType; yearFrom: number; yearTo: number | null };

export type PickerLabels = {
  brand: string;
  bodyType: string;
  model: string;
  year: string;
  chooseBrand: string;
  chooseBody: string;
  chooseModel: string;
  chooseYear: string;
  pickBrandFirst: string;
  pickBodyFirst: string;
  pickModelFirst: string;
  otherBrand: string;
  otherModel: string;
  brandName: string;
  modelName: string;
  loadingModels: string;
  loadFailed: string;
  modelsCount: string;
  bodyTypes: Record<BodyType, string>;
  kind: string;
  chooseKind: string;
  kinds: Record<VehicleKind, string>;
  typeLabel: Record<VehicleKind, string>;
};

const OTHER = "other";
const OLDEST_YEAR = 1980;

/**
 * Interconnected Vehicle type → Brand → Type → Model → Year selects.
 * Submits kind / makeId / bodyType / modelId / year, plus makeName / modelName when "Other" is chosen.
 */
export function VehiclePicker({ makes, labels, lang }: { makes: PickerMake[]; labels: PickerLabels; lang: string }) {
  const uid = useId();
  const [kind, setKind] = useState<VehicleKind | "">(makes.some((m) => m.kind !== "car") ? "" : "car");
  const BODY_ORDER: BodyType[] = kind ? BODY_TYPES_BY_KIND[kind] : [];
  const cache = useRef(new Map<string, PickerModel[]>());
  const [makeId, setMakeId] = useState("");
  const [models, setModels] = useState<PickerModel[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [body, setBody] = useState<BodyType | "">("");
  const [modelId, setModelId] = useState("");
  const [year, setYear] = useState("");
  const maxYear = new Date().getFullYear() + 1;
  const rootRef = useRef<HTMLDivElement>(null);

  // Clear the selection when the surrounding form is reset after a successful save.
  useEffect(() => {
    const form = rootRef.current?.closest("form");
    if (!form) return;
    const onReset = () => {
      setKind("");
      onMake("");
    };
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);

  const sortedMakes = useMemo(
    () =>
      makes
        .filter((m) => m.kind === kind)
        .sort((a, b) => (lang === "ar" ? a.nameAr.localeCompare(b.nameAr, "ar") : a.name.localeCompare(b.name))),
    [makes, lang, kind],
  );

  // Load the brand's models when the brand changes.
  useEffect(() => {
    if (!makeId || makeId === OTHER) return;
    const cached = cache.current.get(makeId);
    if (cached) {
      applyModels(cached);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    fetch(`/api/catalog/models?make=${makeId}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((data: PickerModel[]) => {
        if (cancelled) return;
        cache.current.set(makeId, data);
        applyModels(data);
      })
      .catch(() => !cancelled && setFailed(true))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [makeId]);

  function applyModels(data: PickerModel[]) {
    setModels(data);
    const bodies = new Set(data.map((m) => m.bodyType));
    // A brand with a single body type (e.g. only SUVs) skips that step.
    setBody(bodies.size === 1 ? [...bodies][0] : "");
  }

  const bodyCounts = useMemo(() => {
    const counts = new Map<BodyType, number>();
    for (const m of models ?? []) counts.set(m.bodyType, (counts.get(m.bodyType) ?? 0) + 1);
    return BODY_ORDER.filter((b) => counts.has(b)).map((b) => ({ body: b, count: counts.get(b)! }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models, kind]);

  const modelsForBody = useMemo(() => (models ?? []).filter((m) => m.bodyType === body), [models, body]);
  const model = modelsForBody.find((m) => m.id === modelId);

  const years = useMemo(() => {
    const from = model ? Math.max(model.yearFrom, OLDEST_YEAR) : OLDEST_YEAR;
    const to = model?.yearTo ?? maxYear;
    const list: number[] = [];
    for (let y = Math.min(to, maxYear); y >= from; y--) list.push(y);
    return list;
  }, [model, maxYear]);

  const otherMake = makeId === OTHER;
  const otherModel = otherMake || modelId === OTHER;
  // A typed brand, or a catalog brand with no models yet, offers every type of the kind.
  const bodyOptions = otherMake || (models && models.length === 0) ? BODY_ORDER.map((b) => ({ body: b, count: 0 })) : bodyCounts;

  function onMake(v: string) {
    setMakeId(v);
    setModels(null);
    setFailed(false);
    setBody("");
    setModelId("");
    setYear("");
  }

  const id = (n: string) => `${uid}-${n}`;
  const step = "grid gap-4 sm:grid-cols-2 lg:grid-cols-4";

  return (
    <div ref={rootRef} className="min-w-0 space-y-4">
      {/* Vehicle type: car, motorcycle, quad bike or watercraft */}
      <fieldset>
        <legend className="label">{labels.kind}</legend>
        <input type="hidden" name="kind" value={kind} />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {VEHICLE_KINDS.map((k) => (
            <label
              key={k}
              className="flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-line px-3 text-sm font-medium has-checked:border-brand-500 has-checked:bg-brand-50 has-checked:text-brand-800 has-focus-visible:ring-2 has-focus-visible:ring-brand-500"
            >
              <input
                type="radio"
                name={id("kind")}
                value={k}
                checked={kind === k}
                onChange={() => {
                  setKind(k);
                  onMake("");
                }}
                className="sr-only"
                required
              />
              {labels.kinds[k]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className={step}>
        {/* Brand */}
        <div>
          <label htmlFor={id("make")} className="label">
            {labels.brand}
          </label>
          <select id={id("make")} name="makeId" className="input" required disabled={!kind} value={makeId} onChange={(e) => onMake(e.target.value)}>
            <option value="" disabled>
              {kind ? labels.chooseBrand : labels.chooseKind}
            </option>
            {sortedMakes.map((m) => (
              <option key={m.id} value={m.id}>
                {lang === "ar" ? `${m.nameAr} — ${m.name}` : m.name}
              </option>
            ))}
            <option value={OTHER}>{labels.otherBrand}</option>
          </select>
        </div>

        {/* Body type */}
        <div>
          <label htmlFor={id("body")} className="label">
            {kind ? labels.typeLabel[kind] : labels.bodyType}
          </label>
          <select
            id={id("body")}
            name="bodyType"
            className="input"
            required
            disabled={!makeId || loading || (!otherMake && !models)}
            value={body}
            onChange={(e) => {
              setBody(e.target.value as BodyType);
              setModelId("");
              setYear("");
            }}
          >
            <option value="" disabled>
              {!makeId ? labels.pickBrandFirst : loading ? labels.loadingModels : labels.chooseBody}
            </option>
            {bodyOptions.map(({ body: b, count }) => (
              <option key={b} value={b}>
                {labels.bodyTypes[b]}
                {count > 0 ? ` (${count})` : ""}
              </option>
            ))}
          </select>
        </div>

        {/* Model */}
        <div>
          <label htmlFor={id("model")} className="label">
            {labels.model}
          </label>
          {otherMake ? (
            <select id={id("model")} className="input" disabled value={OTHER}>
              <option value={OTHER}>{labels.otherModel}</option>
            </select>
          ) : (
            <select
              id={id("model")}
              name="modelId"
              className="input"
              required
              disabled={!body}
              value={modelId}
              onChange={(e) => {
                setModelId(e.target.value);
                setYear("");
              }}
            >
              <option value="" disabled>
                {body ? labels.chooseModel : labels.pickBodyFirst}
              </option>
              {modelsForBody.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
              <option value={OTHER}>{labels.otherModel}</option>
            </select>
          )}
        </div>

        {/* Year */}
        <div>
          <label htmlFor={id("year")} className="label">
            {labels.year}
          </label>
          <select
            id={id("year")}
            name="year"
            className="input num"
            required
            disabled={!(model || (otherModel && body))}
            value={year}
            onChange={(e) => setYear(e.target.value)}
          >
            <option value="" disabled>
              {model || (otherModel && body) ? labels.chooseYear : labels.pickModelFirst}
            </option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>
      </div>

      {failed && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {labels.loadFailed}
        </p>
      )}

      {otherModel && (
        <div className="grid gap-4 sm:grid-cols-2">
          {otherMake && (
            <div>
              <label htmlFor={id("make-name")} className="label">
                {labels.brandName}
              </label>
              <input id={id("make-name")} name="makeName" className="input" required dir="ltr" autoComplete="off" />
            </div>
          )}
          <div>
            <label htmlFor={id("model-name")} className="label">
              {labels.modelName}
            </label>
            <input id={id("model-name")} name="modelName" className="input" required dir="ltr" autoComplete="off" />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Nationalities for the employee form, stored by their English name. Kuwaiti and the GCC come
 * first; the rest are sorted by name in the reader's language. Pure module.
 */
export const NATIONALITIES: readonly [en: string, ar: string][] = [
  ["Kuwaiti", "كويتي"],
  ["Saudi", "سعودي"],
  ["Emirati", "إماراتي"],
  ["Qatari", "قطري"],
  ["Bahraini", "بحريني"],
  ["Omani", "عُماني"],
  ["Stateless (Bidoon)", "غير محدد الجنسية (بدون)"],
  ["Egyptian", "مصري"],
  ["Jordanian", "أردني"],
  ["Syrian", "سوري"],
  ["Lebanese", "لبناني"],
  ["Palestinian", "فلسطيني"],
  ["Iraqi", "عراقي"],
  ["Yemeni", "يمني"],
  ["Sudanese", "سوداني"],
  ["Moroccan", "مغربي"],
  ["Tunisian", "تونسي"],
  ["Algerian", "جزائري"],
  ["Libyan", "ليبي"],
  ["Somali", "صومالي"],
  ["Indian", "هندي"],
  ["Pakistani", "باكستاني"],
  ["Bangladeshi", "بنغلاديشي"],
  ["Sri Lankan", "سريلانكي"],
  ["Nepali", "نيبالي"],
  ["Filipino", "فلبيني"],
  ["Indonesian", "إندونيسي"],
  ["Afghan", "أفغاني"],
  ["Iranian", "إيراني"],
  ["Turkish", "تركي"],
  ["Ethiopian", "إثيوبي"],
  ["Eritrean", "إريتري"],
  ["Kenyan", "كيني"],
  ["Ugandan", "أوغندي"],
  ["Ghanaian", "غاني"],
  ["Nigerian", "نيجيري"],
  ["Cameroonian", "كاميروني"],
  ["Chinese", "صيني"],
  ["Vietnamese", "فيتنامي"],
  ["Thai", "تايلاندي"],
  ["Malaysian", "ماليزي"],
  ["Myanmar", "ميانماري"],
  ["British", "بريطاني"],
  ["American", "أمريكي"],
  ["Canadian", "كندي"],
  ["Australian", "أسترالي"],
  ["French", "فرنسي"],
  ["German", "ألماني"],
  ["Italian", "إيطالي"],
  ["Spanish", "إسباني"],
  ["Russian", "روسي"],
  ["Ukrainian", "أوكراني"],
  ["Other", "أخرى"],
];

const PINNED = 7; // Kuwaiti, GCC and Bidoon stay at the top.

/** Options in display order for the given language; a stored value not in the list is kept as an extra option. */
export function nationalityOptions(lang: "en" | "ar", current?: string | null): { value: string; label: string }[] {
  const i = lang === "ar" ? 1 : 0;
  const head = NATIONALITIES.slice(0, PINNED);
  const other = NATIONALITIES.at(-1)!;
  const rest = NATIONALITIES.slice(PINNED, -1).toSorted((a, b) => a[i].localeCompare(b[i], lang));
  const out = [...head, ...rest, other].map((n) => ({ value: n[0], label: n[i] }));
  if (current && !NATIONALITIES.some((n) => n[0] === current)) out.unshift({ value: current, label: current });
  return out;
}

/** The nationality in the reader's language (unknown values as stored). */
export function nationalityLabel(value: string, lang: "en" | "ar"): string {
  const n = NATIONALITIES.find((x) => x[0] === value);
  return n ? n[lang === "ar" ? 1 : 0] : value;
}

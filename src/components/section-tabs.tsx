"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

export type SectionTab = { href: string; label: string; exact?: boolean; /** Other paths that belong under this tab. */ also?: string[] };

/** Tab bar for a section; keeps the period in the query string when moving between report tabs. */
export function SectionTabs({ tabs, label, keepQuery }: { tabs: SectionTab[]; label: string; keepQuery?: string[] }) {
  const pathname = usePathname();
  const sp = useSearchParams();
  const q = new URLSearchParams();
  for (const k of keepQuery ?? []) {
    const v = sp.get(k);
    if (v) q.set(k, v);
  }
  const qs = q.toString() ? `?${q}` : "";
  return <TabsView tabs={tabs} label={label} pathname={pathname} query={qs} />;
}

export function TabsView({ tabs, label, pathname, query = "" }: { tabs: SectionTab[]; label: string; pathname: string; query?: string }) {
  return (
    <nav aria-label={label} className="no-print -mx-4 mb-2 overflow-x-auto px-4 pt-2 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1 border-b border-line">
        {tabs.map((tab) => {
          const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href) || !!tab.also?.some((h) => pathname.startsWith(h));
          return (
            <li key={tab.href}>
              <Link
                href={tab.href + query}
                aria-current={active ? "page" : undefined}
                className={`-mb-px inline-flex min-h-10 items-center border-b-2 px-3 text-sm font-medium transition-colors ${
                  active ? "border-brand-600 text-brand-700" : "border-transparent text-muted hover:border-silver-300 hover:text-ink"
                }`}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Second row of links, shown on the pages of one group (e.g. all reports). */
export function SubTabs({ groups, label }: { groups: SectionTab[][]; label: string }) {
  const pathname = usePathname();
  const sp = useSearchParams();
  const group = groups.find((g) => g.some((x) => pathname.startsWith(x.href)));
  if (!group) return null;
  const q = new URLSearchParams();
  for (const k of ["p", "y", "m", "q", "from", "to"]) {
    const v = sp.get(k);
    if (v) q.set(k, v);
  }
  const qs = q.toString() ? `?${q}` : "";
  return (
    <nav aria-label={label} className="no-print -mx-4 mb-3 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1.5">
        {group.map((x) => {
          const active = pathname.startsWith(x.href);
          return (
            <li key={x.href}>
              <Link href={x.href + qs} aria-current={active ? "page" : undefined} className={`inline-flex min-h-9 items-center rounded-full border px-3 text-sm ${active ? "border-brand-600 bg-brand-50 font-semibold text-brand-800" : "border-line text-muted hover:text-ink"}`}>
                {x.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

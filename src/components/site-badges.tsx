import pkg from "../../package.json";
import type { Locale } from "@/i18n";

/** Only the live site runs with VERCEL_ENV=production; preview deployments and local runs are test servers. */
export const IS_TEST_SERVER = process.env.VERCEL_ENV !== "production";

/** e.g. "v1.0.0 (e390c53)": the release number, then the exact build so two sites can be told apart. */
export const APP_VERSION = `v${pkg.version}${process.env.VERCEL_GIT_COMMIT_SHA ? ` (${process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7)})` : ""}`;

/**
 * Shown on every page of both sites: the version in the bottom corner and, away from the live site,
 * a fixed "Test Server" label. Neither can be clicked, so they never get in the way of a button
 * underneath, and neither is printed.
 */
export function SiteBadges({ lang }: { lang: Locale }) {
  return (
    <>
      {IS_TEST_SERVER && (
        <div className="no-print pointer-events-none fixed inset-x-0 top-0 z-[100] flex justify-center">
          <span className="rounded-b-md bg-amber-400 px-3 py-0.5 text-xs font-bold tracking-wide text-black shadow-md ring-1 ring-black/20">
            {lang === "ar" ? "خادم تجريبي · Test Server" : "Test Server"}
          </span>
        </div>
      )}
      <span
        dir="ltr"
        // The corner away from the sidebar: bottom right in English, bottom left in Arabic.
        className={`no-print pointer-events-none fixed bottom-1 z-[100] rounded bg-white/90 px-1.5 py-0.5 text-[11px] leading-none text-muted ${lang === "ar" ? "left-2" : "right-2"}`}
      >
        {APP_VERSION}
      </span>
    </>
  );
}

import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { isLocale } from "@/i18n";
import { can, getCurrentUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { todayKuwait } from "@/lib/dates";
import { parsePeriod } from "@/lib/period";
import { buildFinanceExport, type FinanceExport } from "@/lib/finance-export";
import { toXlsx } from "@/lib/export/xlsx";
import { toPdf } from "@/lib/export/pdf";

// Printing a PDF starts a headless Chrome, which needs a little time and memory.
export const maxDuration = 60;

const REPORTS: FinanceExport[] = ["pnl", "cashflow", "balance", "expenses"];

/** Downloads a finance tab as Excel (?format=xlsx) or PDF (?format=pdf), for the same period and filter as the page. */
export async function GET(req: NextRequest, ctx: RouteContext<"/[lang]/finance/export/[report]">) {
  const { lang, report } = await ctx.params;
  if (!isLocale(lang) || !REPORTS.includes(report as FinanceExport)) return new Response("Not found", { status: 404 });
  const user = await getCurrentUser();
  if (!user) return new Response("Sign in first", { status: 401 });
  if (!can(user, "finance.view")) return new Response("Not allowed", { status: 403 });

  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const format = sp.format === "pdf" ? "pdf" : "xlsx";
  const period = parsePeriod(sp, todayKuwait());
  const db = await getDb();
  const doc = await buildFinanceExport(db, report as FinanceExport, period, lang, user, { cat: sp.cat });

  const body = format === "pdf" ? await toPdf(doc) : await toXlsx(doc);
  await audit("finance.export", null, { report: doc.title, period: doc.period, format: format === "pdf" ? "PDF" : "Excel" });

  const file = `${doc.filename}.${format}`;
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      // ASCII fallback name plus the real (possibly Arabic) name.
      "Content-Disposition": `attachment; filename="${file.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file)}`,
      "Cache-Control": "private, no-store",
    },
  });
}

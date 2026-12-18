import "server-only";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { schema, type Db } from "@/db";
import { formatDate, formatDateTime, getDictionary, type Locale } from "@/i18n";
import { previousPeriod, type Period } from "@/lib/period";
import { periodTitle } from "@/lib/finance-ui";
import type { Line } from "@/components/finance/statement";
import type { ExportDoc, ExportRow, ExportTable } from "@/lib/export/types";
import { UUID_RE } from "@/lib/actions/helpers";
import { balanceSheet, balanceSheetLines, cashFlow, cashFlowLines, profitAndLoss, profitLines } from "@/lib/statements";
import { todayKuwait } from "@/lib/dates";
import { addDaysIso } from "@/lib/hr";

export type FinanceExport = "pnl" | "cashflow" | "balance" | "expenses";

type Who = { name: string };

function footer(lang: Locale, who: Who): string {
  return getDictionary(lang).finance.export.generated.replace("{date}", formatDateTime(new Date(), lang)).replace("{name}", who.name);
}

const slug = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

/** A statement (label, this period, previous, change) as an export table; costs become negative amounts. */
function statementTable(title: string, lines: Line[], heads: { item: string; current: string; previous: string; change: string }): ExportTable {
  const shown = (l: Line, v: number) => (l.negative ? -Math.abs(v) : v);
  const rows: ExportRow[] = lines.map((l) => {
    const label = String(l.label);
    if (l.kind === "section") return { cells: [label, null, null, null], style: "section" };
    const cur = shown(l, l.value);
    const prev = l.previous === undefined ? null : shown(l, l.previous);
    const style = l.kind === "grand" ? "grand" : l.kind === "total" ? "total" : l.level === 1 ? "sub" : undefined;
    return { cells: [label, Math.round(cur), prev === null ? null : Math.round(prev), prev === null ? null : Math.round(cur - prev)], style };
  });
  return {
    title,
    columns: [
      { header: heads.item, kind: "text", width: 3 },
      { header: heads.current, kind: "money", width: 1.4 },
      { header: heads.previous, kind: "money", width: 1.4 },
      { header: heads.change, kind: "change", width: 1.4 },
    ],
    rows,
  };
}

/** Builds the export for one finance tab, with the same figures the page shows. */
export async function buildFinanceExport(db: Db, kind: FinanceExport, period: Period, lang: Locale, who: Who, params: { cat?: string } = {}): Promise<ExportDoc> {
  const t = getDictionary(lang);
  const pt = periodTitle(period, lang);
  const heads = { item: t.finance.export.item, current: pt, previous: t.finance.period.previous, change: t.finance.period.change };
  const base = { lang, period: pt, generated: footer(lang, who) };

  if (kind === "pnl") {
    const prevRange = previousPeriod(period);
    const [cur, prev] = await Promise.all([profitAndLoss(db, period.from, period.to), profitAndLoss(db, prevRange.from, prevRange.to)]);
    const P = t.finance.pnl;
    return { ...base, title: P.title, filename: `${slug(P.title)}-${period.from}-${period.to}`, tables: [statementTable(P.title, profitLines(cur, prev, t, lang), heads)] };
  }

  if (kind === "cashflow") {
    const C = t.finance.cashflow;
    const prevRange = previousPeriod(period);
    const [cur, prev] = await Promise.all([cashFlow(db, period.from, period.to), cashFlow(db, prevRange.from, prevRange.to)]);
    return { ...base, title: C.title, filename: `${slug(C.title)}-${period.from}-${period.to}`, tables: [statementTable(C.title, cashFlowLines(cur, prev, t, lang), heads)] };
  }

  if (kind === "balance") {
    const R = t.finance.reports;
    const today = todayKuwait();
    const asAt = period.to > today ? today : period.to;
    const [cur, prev] = await Promise.all([balanceSheet(db, asAt), balanceSheet(db, addDaysIso(period.from, -1))]);
    return {
      ...base,
      period: R.asAt.replace("{date}", formatDate(asAt, lang)),
      title: R.balanceTitle,
      filename: `${slug(R.balanceTitle)}-${asAt}`,
      tables: [statementTable(R.balanceTitle, balanceSheetLines(cur, prev, t, lang), { ...heads, current: formatDate(asAt, lang) })],
    };
  }

  // Expenses: every expense in the period (optionally one category), then totals by category.
  const X = t.finance.expenses;
  const cat = params.cat && UUID_RE.test(params.cat) ? params.cat : undefined;
  const [categories, rows] = await Promise.all([
    db.select().from(schema.expenseCategories).orderBy(asc(schema.expenseCategories.sortOrder), asc(schema.expenseCategories.nameEn)),
    db
      .select()
      .from(schema.expenses)
      .where(and(gte(schema.expenses.date, period.from), lte(schema.expenses.date, period.to), cat ? eq(schema.expenses.categoryId, cat) : undefined))
      .orderBy(desc(schema.expenses.date), desc(schema.expenses.createdAt)),
  ]);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const catName = (id: string) => {
    const c = byId.get(id);
    return c ? (lang === "ar" ? c.nameAr : c.nameEn) : "—";
  };
  const total = rows.reduce((a, r) => a + r.amountFils, 0);
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.categoryId, (totals.get(r.categoryId) ?? 0) + r.amountFils);
  const covers = (r: (typeof rows)[number]) => (r.periodFrom && r.periodTo ? `${formatDate(r.periodFrom, lang)} – ${formatDate(r.periodTo, lang)}` : "");

  return {
    ...base,
    title: X.title,
    filename: `${slug(X.title)}-${period.from}-${period.to}`,
    subtitle: cat ? [`${X.category}: ${catName(cat)}`] : undefined,
    tables: [
      {
        title: X.title,
        columns: [
          { header: X.date, kind: "date", width: 1.1 },
          { header: X.category, kind: "text", width: 1.4 },
          { header: X.description, kind: "text", width: 2.4 },
          { header: X.vendor, kind: "text", width: 1.4 },
          { header: X.method, kind: "text", width: 1 },
          { header: X.reference, kind: "text", width: 1.2 },
          { header: X.period, kind: "text", width: 1.6 },
          { header: X.amount, kind: "money", width: 1.2 },
        ],
        rows: [
          ...rows.map(
            (r): ExportRow => ({
              cells: [r.date, catName(r.categoryId), r.description, r.vendor ?? "", t.invoices.methods[r.method], r.reference ?? "", covers(r), r.amountFils],
            }),
          ),
          { cells: [X.total, null, null, null, null, null, null, total], style: "grand" },
        ],
      },
      {
        title: X.byCategory,
        columns: [
          { header: X.category, kind: "text", width: 2 },
          { header: X.amount, kind: "money", width: 1.2 },
          { header: t.finance.export.share, kind: "text", width: 0.8 },
        ],
        rows: [
          ...[...totals.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([id, v]): ExportRow => ({ cells: [catName(id), v, total ? `${((v / total) * 100).toFixed(1)}%` : "—"] })),
          { cells: [X.total, total, total ? "100%" : "—"], style: "grand" },
        ],
      },
    ],
  };
}

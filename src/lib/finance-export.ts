import "server-only";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { schema, type Db } from "@/db";
import { formatDate, formatDateTime, getDictionary, type Locale } from "@/i18n";
import { cashAt, financeReport, getFinanceSettings } from "@/lib/finance";
import { cashflowLines, pnlLines } from "@/lib/finance-lines";
import { previousPeriod, type Period } from "@/lib/period";
import { periodTitle } from "@/lib/finance-ui";
import { monthLabel } from "@/components/hr/ui";
import type { Line } from "@/components/finance/statement";
import type { ExportDoc, ExportRow, ExportTable } from "@/lib/export/types";
import { UUID_RE } from "@/lib/actions/helpers";

export type FinanceExport = "pnl" | "cashflow" | "expenses";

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
    const [report, prev] = await Promise.all([financeReport(db, period.from, period.to), financeReport(db, prevRange.from, prevRange.to)]);
    const P = t.finance.pnl;
    return {
      ...base,
      title: P.title,
      filename: `${slug(P.title)}-${period.from}-${period.to}`,
      subtitle: report.uncostedItems > 0 ? [P.missingCost.replace("{n}", String(report.uncostedItems))] : undefined,
      tables: [statementTable(P.title, pnlLines(report.total, prev.total, report, t, lang), heads)],
    };
  }

  if (kind === "cashflow") {
    const C = t.finance.cashflow;
    const settings = await getFinanceSettings(db);
    const clamp = (d: string) => (d < settings.openingDate ? settings.openingDate : d);
    const prevRange = previousPeriod(period);
    const curFrom = clamp(period.from);
    const prevFrom = clamp(prevRange.from);
    const [cur, prev, opening, prevOpening] = await Promise.all([
      period.to >= curFrom ? financeReport(db, curFrom, period.to) : null,
      prevRange.to >= prevFrom ? financeReport(db, prevFrom, prevRange.to) : null,
      cashAt(db, curFrom),
      cashAt(db, prevFrom),
    ]);
    const tables = [statementTable(C.title, cashflowLines(cur, prev, opening, prevOpening, t), heads)];
    if (cur && cur.months.length > 1) {
      let bal = opening;
      tables.push({
        title: C.monthly,
        columns: [
          { header: t.hr.payroll.period, kind: "text", width: 2 },
          { header: C.in, kind: "money", width: 1.3 },
          { header: C.out, kind: "money", width: 1.3 },
          { header: C.net, kind: "money", width: 1.3 },
          { header: C.closing, kind: "money", width: 1.3 },
        ],
        rows: cur.months.map((m) => {
          bal += m.figures.cash.net;
          return { cells: [monthLabel(+m.key.slice(0, 4), +m.key.slice(5, 7), lang), Math.round(m.figures.cash.in), -Math.round(m.figures.cash.out), Math.round(m.figures.cash.net), Math.round(bal)] };
        }),
      });
    }
    return {
      ...base,
      title: C.title,
      filename: `${slug(C.title)}-${period.from}-${period.to}`,
      subtitle: period.from < settings.openingDate ? [C.beforeOpening.replace("{date}", formatDate(settings.openingDate, lang))] : undefined,
      tables,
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

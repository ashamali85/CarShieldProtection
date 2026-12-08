import { PAYMENT_METHODS } from "@/lib/payment-methods";
import type { Dictionary, Locale } from "@/i18n";
import { SERVICE_CATEGORIES } from "@/lib/service-categories";
import type { FinanceReport, MonthFigures } from "@/lib/finance";
import type { Line } from "@/components/finance/statement";

export const pct = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : "—");

/** The P&L as statement lines, current vs previous. */
export function pnlLines(cur: MonthFigures, prev: MonthFigures, report: FinanceReport, t: Dictionary, lang: Locale): Line[] {
  const P = t.finance.pnl;
  const cats = SERVICE_CATEGORIES;
  const opexCodes = [...new Set([...Object.keys(cur.opexByCategory), ...Object.keys(prev.opexByCategory)])];
  const catName = (code: string) => {
    const c = report.categories.find((x) => x.code === code);
    return c ? (lang === "ar" ? c.nameAr : c.nameEn) : code;
  };
  const order = (code: string) => report.categories.findIndex((x) => x.code === code);
  const lines: Line[] = [
    { label: P.revenue, value: 0, kind: "section" },
    ...cats
      .filter((c) => cur.revenueByCategory[c] || prev.revenueByCategory[c])
      .map((c): Line => ({ label: t.services.categories[c], value: cur.revenueByCategory[c], previous: prev.revenueByCategory[c], level: 1 })),
    ...(cur.discounts || prev.discounts ? [{ label: P.discounts, value: cur.discounts, previous: prev.discounts, level: 1, negative: true, costLike: true } as Line] : []),
    { label: P.netRevenue, value: cur.netRevenue, previous: prev.netRevenue, kind: "total" },
    { label: P.cogs, value: 0, kind: "section" },
    { label: P.materials, value: cur.materials, previous: prev.materials, level: 1, negative: true, costLike: true },
    { label: `${P.grossProfit} · ${pct(cur.grossProfit, cur.netRevenue)}`, value: cur.grossProfit, previous: prev.grossProfit, kind: "total" },
    { label: P.opex, value: 0, kind: "section" },
    { label: P.payroll, value: cur.payrollFixed, previous: prev.payrollFixed, level: 1, negative: true, costLike: true },
    ...(cur.payrollExtra || prev.payrollExtra ? [{ label: P.overtime, value: cur.payrollExtra, previous: prev.payrollExtra, level: 1, negative: true, costLike: true } as Line] : []),
    ...(cur.employerPifss || prev.employerPifss ? [{ label: P.employerPifss, value: cur.employerPifss, previous: prev.employerPifss, level: 1, negative: true, costLike: true } as Line] : []),
    ...opexCodes
      .sort((a, b) => order(a) - order(b))
      .map((code): Line => ({ label: catName(code), value: cur.opexByCategory[code] ?? 0, previous: prev.opexByCategory[code] ?? 0, level: 1, negative: true, costLike: true })),
    ...(cur.stockLoss || prev.stockLoss ? [{ label: P.stockLoss, value: cur.stockLoss, previous: prev.stockLoss, level: 1, negative: true, costLike: true } as Line] : []),
    { label: P.totalOpex, value: cur.totalOpex, previous: prev.totalOpex, kind: "total", negative: true, costLike: true },
    { label: P.operatingProfit, value: cur.operatingProfit, previous: prev.operatingProfit, kind: "total" },
    ...(cur.otherIncome || prev.otherIncome ? [{ label: P.otherIncome, value: cur.otherIncome, previous: prev.otherIncome, level: 1 } as Line] : []),
    { label: `${cur.netProfit < 0 ? P.netLoss : P.netProfit} · ${pct(cur.netProfit, cur.netRevenue)}`, value: cur.netProfit, previous: prev.netProfit, kind: "grand" },
  ];
  return lines;
}


/** The cash flow statement as lines, this period vs the previous one (null = before cash was tracked). */
export function cashflowLines(cur: FinanceReport | null, prev: FinanceReport | null, opening: number, prevOpening: number, t: Dictionary): Line[] {
  const C = t.finance.cashflow;
  const c = cur?.total.cash;
  const p = prev?.total.cash;
  const z = 0;
  const methods = PAYMENT_METHODS.filter((m) => c?.fromCustomers[m] || p?.fromCustomers[m]);

  return [
    { label: C.opening, value: opening, previous: prevOpening, kind: "total" },
    { label: C.operating, value: 0, kind: "section" },
    ...methods.map((m): Line => ({ label: `${C.fromCustomers} · ${t.invoices.methods[m]}`, value: c?.fromCustomers[m] ?? z, previous: p?.fromCustomers[m] ?? z, level: 1 })),
    ...(methods.length === 0 ? [{ label: C.fromCustomers, value: 0, previous: 0, level: 1 } as Line] : []),
    ...(c?.otherIncome || p?.otherIncome ? [{ label: C.otherIncome, value: c?.otherIncome ?? z, previous: p?.otherIncome ?? z, level: 1 } as Line] : []),
    { label: C.paidExpenses, value: c?.expenses ?? z, previous: p?.expenses ?? z, level: 1, negative: true, costLike: true },
    { label: C.paidSuppliers, value: c?.suppliers ?? z, previous: p?.suppliers ?? z, level: 1, negative: true, costLike: true },
    { label: C.paidSalaries, value: c?.salaries ?? z, previous: p?.salaries ?? z, level: 1, negative: true, costLike: true },
    ...(c?.pifss || p?.pifss ? [{ label: C.paidPifss, value: c?.pifss ?? z, previous: p?.pifss ?? z, level: 1, negative: true, costLike: true } as Line] : []),
    { label: C.netOperating, value: c?.operating ?? z, previous: p?.operating ?? z, kind: "total" },
    { label: C.investing, value: 0, kind: "section" },
    { label: C.equipment, value: c?.equipment ?? z, previous: p?.equipment ?? z, level: 1, negative: true, costLike: true },
    ...(c?.depositsOut || p?.depositsOut ? [{ label: C.depositsOut, value: c?.depositsOut ?? z, previous: p?.depositsOut ?? z, level: 1, negative: true, costLike: true } as Line] : []),
    ...(c?.depositsIn || p?.depositsIn ? [{ label: C.depositsIn, value: c?.depositsIn ?? z, previous: p?.depositsIn ?? z, level: 1 } as Line] : []),
    { label: C.netInvesting, value: c?.investing ?? z, previous: p?.investing ?? z, kind: "total" },
    { label: C.financing, value: 0, kind: "section" },
    { label: C.capitalIn, value: c?.capitalIn ?? z, previous: p?.capitalIn ?? z, level: 1 },
    { label: C.loansIn, value: c?.loansIn ?? z, previous: p?.loansIn ?? z, level: 1 },
    { label: C.drawings, value: c?.drawings ?? z, previous: p?.drawings ?? z, level: 1, negative: true, costLike: true },
    { label: C.loansOut, value: c?.loansOut ?? z, previous: p?.loansOut ?? z, level: 1, negative: true, costLike: true },
    { label: C.netFinancing, value: c?.financing ?? z, previous: p?.financing ?? z, kind: "total" },
    { label: C.netChange, value: c?.net ?? z, previous: p?.net ?? z, kind: "total" },
    { label: C.closing, value: opening + (c?.net ?? 0), previous: prevOpening + (p?.net ?? 0), kind: "grand" },
  ];
}

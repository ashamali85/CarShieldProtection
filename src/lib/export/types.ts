/** A report ready to be written as Excel or PDF. Pure types. */

export type ColumnKind = "text" | "money" | "date" | "change";

export type ExportColumn = { header: string; kind: ColumnKind; /** Relative width for Excel and PDF. */ width?: number };

/** One row; money is in fils (signed), dates are "YYYY-MM-DD", null leaves the cell empty. */
export type ExportRow = {
  cells: (string | number | null)[];
  /** section = heading row, sub = indented item, total/grand = bold with a rule above. */
  style?: "section" | "sub" | "total" | "grand";
};

export type ExportTable = { title: string; columns: ExportColumn[]; rows: ExportRow[] };

export type ExportDoc = {
  /** e.g. "Profit & loss" */
  title: string;
  /** e.g. "November 2026" */
  period: string;
  /** Extra lines under the title (filters, notes). */
  subtitle?: string[];
  lang: "en" | "ar";
  /** File name without extension. */
  filename: string;
  tables: ExportTable[];
  /** Footer line, e.g. "Generated 4 Dec 2026, 21:30 by Admin". */
  generated: string;
};

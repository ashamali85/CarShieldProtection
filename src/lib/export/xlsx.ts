import "server-only";
import ExcelJS from "exceljs";
import type { ExportDoc } from "./types";

const KWD = '#,##0.000;[Red]-#,##0.000;"–"';
const BRAND = "FF0B2A5B";

/** Writes the report as an .xlsx workbook: one sheet per table, amounts as real numbers in KWD. */
export async function toXlsx(doc: ExportDoc): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Bee Protection";
  wb.created = new Date();
  const rtl = doc.lang === "ar";
  const used = new Set<string>();

  for (const table of doc.tables) {
    // Sheet names: 31 characters, no []:*?/\ and unique.
    let name = table.title.replace(/[[\]:*?/\\]/g, " ").slice(0, 31) || "Sheet";
    while (used.has(name)) name = `${name.slice(0, 28)} ${used.size + 1}`;
    used.add(name);
    const ws = wb.addWorksheet(name, { views: [{ rightToLeft: rtl, state: "frozen", ySplit: 0 }] });
    const n = table.columns.length;

    // Title block
    ws.addRow([doc.title]).font = { bold: true, size: 14, color: { argb: BRAND } };
    ws.addRow([doc.period]).font = { size: 11, color: { argb: "FF555555" } };
    for (const s of doc.subtitle ?? []) ws.addRow([s]).font = { italic: true, size: 10, color: { argb: "FF8A6D00" } };
    if (table.title !== doc.title) ws.addRow([table.title]).font = { bold: true, size: 12 };
    ws.addRow([]);

    const header = ws.addRow(table.columns.map((c) => c.header));
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.eachCell((cell) => {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } };
      cell.alignment = { vertical: "middle", wrapText: true };
    });
    ws.views = [{ rightToLeft: rtl, state: "frozen", ySplit: header.number }];

    for (const r of table.rows) {
      const values = r.cells.map((v, i) => {
        if (v === null) return null;
        const kind = table.columns[i].kind;
        if ((kind === "money" || kind === "change") && typeof v === "number") return v / 1000;
        if (kind === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00Z`);
        return v;
      });
      const row = ws.addRow(values);
      table.columns.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        if (c.kind === "money" || c.kind === "change") cell.numFmt = KWD;
        if (c.kind === "date") cell.numFmt = "yyyy-mm-dd";
      });
      if (r.style === "section") {
        row.font = { bold: true, color: { argb: "FF555555" } };
        row.eachCell({ includeEmpty: true }, (cell, col) => {
          if (col <= n) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F3F7" } };
        });
      } else if (r.style === "sub") {
        row.getCell(1).alignment = { indent: 2 };
      } else if (r.style === "total" || r.style === "grand") {
        row.font = { bold: true, size: r.style === "grand" ? 12 : 11 };
        row.eachCell({ includeEmpty: true }, (cell, col) => {
          if (col > n) return;
          cell.border = { top: { style: r.style === "grand" ? "double" : "thin", color: { argb: "FF999999" } } };
          if (r.style === "grand") cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EEF9" } };
        });
      }
    }

    ws.addRow([]);
    ws.addRow([doc.generated]).font = { italic: true, size: 9, color: { argb: "FF888888" } };

    const totalWidth = table.columns.reduce((a, c) => a + (c.width ?? 1), 0);
    table.columns.forEach((c, i) => {
      ws.getColumn(i + 1).width = Math.max(10, Math.round(((c.width ?? 1) / totalWidth) * 110));
    });
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

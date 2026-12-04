import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { formatMoney } from "@/i18n";
import type { ExportDoc, ExportTable } from "./types";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// The app's own fonts, embedded so Arabic renders correctly (the server's Chrome has no Arabic fonts).
const FONT_DIR = path.join(process.cwd(), "node_modules/@fontsource-variable/readex-pro/files");
let fontCss: Promise<string> | null = null;
function fonts(): Promise<string> {
  fontCss ??= Promise.all(
    [
      ["readex-pro-arabic-wght-normal.woff2", "U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC"],
      ["readex-pro-latin-wght-normal.woff2", "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD"],
    ].map(async ([file, range]) => {
      const b64 = (await readFile(path.join(FONT_DIR, file))).toString("base64");
      return `@font-face{font-family:"Readex Pro";font-weight:160 700;src:url(data:font/woff2;base64,${b64}) format("woff2");unicode-range:${range};}`;
    }),
  ).then((rules) => rules.join("\n"));
  return fontCss;
}

function cell(table: ExportTable, i: number, v: string | number | null, lang: "en" | "ar"): string {
  if (v === null) return "";
  const kind = table.columns[i].kind;
  if ((kind === "money" || kind === "change") && typeof v === "number") {
    if (v === 0) return kind === "change" ? "—" : `<span dir="ltr">${esc(formatMoney(0, lang))}</span>`;
    const s = formatMoney(Math.abs(v), lang);
    // dir="ltr" keeps the sign before the number in Arabic too.
    return v < 0 ? `<span class="neg" dir="ltr">−${esc(s)}</span>` : `<span dir="ltr">${kind === "change" ? "+" : ""}${esc(s)}</span>`;
  }
  if (kind === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    return esc(new Intl.DateTimeFormat(lang === "ar" ? "ar-KW-u-nu-latn" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(Date.parse(v)));
  }
  return esc(String(v));
}

/** The report as a self-contained, print-ready HTML page. */
export async function reportHtml(doc: ExportDoc): Promise<string> {
  const rtl = doc.lang === "ar";
  const tables = doc.tables
    .map((t) => {
      const total = t.columns.reduce((a, c) => a + (c.width ?? 1), 0);
      const cols = t.columns.map((c) => `<col style="width:${(((c.width ?? 1) / total) * 100).toFixed(1)}%">`).join("");
      const head = t.columns.map((c) => `<th class="${c.kind === "money" || c.kind === "change" ? "num" : ""}">${esc(c.header)}</th>`).join("");
      const body = t.rows
        .map((r) => {
          if (r.style === "section") return `<tr class="section"><td colspan="${t.columns.length}">${esc(String(r.cells[0] ?? ""))}</td></tr>`;
          return `<tr class="${r.style ?? ""}">${r.cells.map((v, i) => `<td class="${t.columns[i].kind === "money" || t.columns[i].kind === "change" ? "num" : t.columns[i].kind === "date" ? "nowrap" : ""}">${cell(t, i, v, doc.lang)}</td>`).join("")}</tr>`;
        })
        .join("");
      const heading = t.title !== doc.title ? `<h2>${esc(t.title)}</h2>` : "";
      return `<section>${heading}<table><colgroup>${cols}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></section>`;
    })
    .join("");

  return `<!DOCTYPE html><html lang="${doc.lang}" dir="${rtl ? "rtl" : "ltr"}"><head><meta charset="utf-8"><title>${esc(doc.title)}</title><style>
${await fonts()}
*{box-sizing:border-box}
body{font-family:"Readex Pro",sans-serif;color:#141b2d;font-size:10.5px;margin:0}
header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #0b2a5b;padding-bottom:10px;margin-bottom:14px}
.brand{font-weight:700;color:#0b2a5b;font-size:13px}
h1{font-size:20px;margin:0 0 2px;color:#0b2a5b}
.period{color:#556;font-size:12px}
.note{background:#fff7e0;border:1px solid #f0d58a;color:#6b5000;padding:6px 8px;border-radius:6px;margin:0 0 10px}
h2{font-size:13px;margin:18px 0 6px}
table{width:100%;border-collapse:collapse;table-layout:fixed}
th{background:#0b2a5b;color:#fff;font-weight:600;text-align:start;padding:6px 7px;font-size:10px}
td{padding:5px 7px;border-bottom:1px solid #e4e7ee;vertical-align:top;overflow-wrap:anywhere}
.num{text-align:end;white-space:nowrap;font-variant-numeric:tabular-nums}
tr.section td{background:#f1f3f7;font-weight:600;color:#556;font-size:9.5px;text-transform:uppercase;letter-spacing:.03em;padding-top:8px}
tr.sub td:first-child{padding-inline-start:20px;color:#445}
tr.total td{font-weight:600;border-top:1px solid #99a}
tr.grand td{font-weight:700;font-size:11.5px;background:#e8eef9;border-top:2px double #778}
.neg{color:#b42318}
.nowrap{white-space:nowrap}
thead{display:table-header-group}
tr{break-inside:avoid}
footer{margin-top:16px;color:#889;font-size:9px}
</style></head><body>
<header><div><h1>${esc(doc.title)}</h1><div class="period">${esc(doc.period)}</div></div><div class="brand">${rtl ? "بي بروتكشن" : "Bee Protection"}</div></header>
${(doc.subtitle ?? []).map((s) => `<p class="note">${esc(s)}</p>`).join("")}
${tables}
<footer>${esc(doc.generated)}</footer>
</body></html>`;
}

/** Prints the report to an A4 PDF with a headless Chrome. */
export async function toPdf(doc: ExportDoc): Promise<Buffer> {
  const html = await reportHtml(doc);
  const browser = await puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true });
  try {
    const page = await browser.newPage();
    // Nothing outside this page is loaded.
    await page.setRequestInterception(true);
    page.on("request", (r) => (r.url().startsWith("data:") || r.url() === "about:blank" ? r.continue() : r.abort()));
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    const wide = doc.tables.some((t) => t.columns.length > 6);
    const pdf = await page.pdf({
      format: "A4",
      landscape: wide,
      printBackground: true,
      margin: { top: "14mm", bottom: "16mm", left: "12mm", right: "12mm" },
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: `<div style="width:100%;font-size:8px;color:#889;text-align:center;font-family:sans-serif"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
}

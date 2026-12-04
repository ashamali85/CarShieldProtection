import type { Dictionary } from "@/i18n";

/** Excel and PDF download links for a finance report (plain links: the browser downloads the file). */
export function ExportButtons({ href, t }: { href: string; t: Dictionary }) {
  const E = t.finance.export;
  const join = href.includes("?") ? "&" : "?";
  const icon = (d: string) => (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
  const down = "M12 4v11m0 0-4-4m4 4 4-4M5 19h14";
  return (
    <div className="flex items-center gap-2" role="group" aria-label={E.label}>
      <a href={`${href}${join}format=xlsx`} download className="btn-secondary gap-1.5" title={E.excelTitle}>
        {icon(down)}
        {E.excel}
      </a>
      <a href={`${href}${join}format=pdf`} download className="btn-secondary gap-1.5" title={E.pdfTitle}>
        {icon(down)}
        {E.pdf}
      </a>
    </div>
  );
}

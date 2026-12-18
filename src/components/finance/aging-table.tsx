import { AGING_BUCKETS, type Aging } from "@/lib/aging";

/** A who-owes-what table split by how late each amount is. */
export function AgingTable({ rows, total, nameLabel, labels, money }: { rows: { key: string; name: string; aging: Aging }[]; total: Aging; nameLabel: string; labels: Record<(typeof AGING_BUCKETS)[number] | "total", string>; money: (fils: number) => string }) {
  const cell = (f: number) => (f === 0 ? "" : money(f));
  return (
    <div className="table-wrap">
      <table className="table min-w-[44rem]">
        <thead>
          <tr>
            <th>{nameLabel}</th>
            {AGING_BUCKETS.map((b) => (
              <th key={b} className="text-end">
                {labels[b]}
              </th>
            ))}
            <th className="text-end">{labels.total}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="auto-dir font-medium">{r.name}</td>
              {AGING_BUCKETS.map((b) => (
                <td key={b} className={`num text-end whitespace-nowrap ${b !== "notDue" && r.aging[b] > 0 ? "text-red-700" : ""}`}>
                  {cell(r.aging[b])}
                </td>
              ))}
              <td className="num text-end font-medium whitespace-nowrap">{money(r.aging.total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="px-4 py-3">{labels.total}</td>
            {AGING_BUCKETS.map((b) => (
              <td key={b} className="num px-4 py-3 text-end whitespace-nowrap">
                {cell(total[b])}
              </td>
            ))}
            <td className="num px-4 py-3 text-end whitespace-nowrap">{money(total.total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

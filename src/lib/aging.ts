/** Splits what is owed by how many days past its due date it is. Pure module. */
export const AGING_BUCKETS = ["notDue", "d30", "d60", "d90", "d90plus"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
export type Aging = Record<AgingBucket, number> & { total: number };

export const emptyAging = (): Aging => ({ notDue: 0, d30: 0, d60: 0, d90: 0, d90plus: 0, total: 0 });

/** Whole days from `due` to `today` (negative when not yet due). */
export function daysLate(due: string, today: string): number {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86_400_000);
}

export function bucketOf(due: string, today: string): AgingBucket {
  const d = daysLate(due, today);
  return d <= 0 ? "notDue" : d <= 30 ? "d30" : d <= 60 ? "d60" : d <= 90 ? "d90" : "d90plus";
}

/** Adds each open amount to its bucket, grouped by a key (supplier or customer). */
export function ageBy<T>(rows: T[], today: string, pick: (r: T) => { key: string; name: string; due: string; balance: number }): { rows: { key: string; name: string; aging: Aging }[]; total: Aging } {
  const by = new Map<string, { key: string; name: string; aging: Aging }>();
  const total = emptyAging();
  for (const r of rows) {
    const { key, name, due, balance } = pick(r);
    if (balance <= 0) continue;
    const row = by.get(key) ?? { key, name, aging: emptyAging() };
    const b = bucketOf(due, today);
    row.aging[b] += balance;
    row.aging.total += balance;
    total[b] += balance;
    total.total += balance;
    by.set(key, row);
  }
  return { rows: [...by.values()].sort((a, b) => b.aging.total - a.aging.total), total };
}

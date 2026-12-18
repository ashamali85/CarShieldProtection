import { Suspense } from "react";
import Link from "next/link";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { postJournal, reverseJournal } from "@/lib/actions/accounting";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/ui";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { RowDelete } from "@/components/finance/row-delete";

export default function Page(props: PageProps<"/[lang]/finance/journal">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Journal {...props} />
    </Suspense>
  );
}

async function Journal({ params }: PageProps<"/[lang]/finance/journal">) {
  const { lang, t } = await pageContext(params, { perm: "finance.accounting" });
  const J = t.finance.journal;
  const today = todayKuwait();
  const db = await getDb();
  const [accounts, entries] = await Promise.all([
    db.select().from(schema.glAccounts).where(eq(schema.glAccounts.active, true)).orderBy(schema.glAccounts.code),
    db
      .select({ e: schema.journalEntries, amount: sql<string>`(select coalesce(sum(l.debit_fils), 0) from journal_lines l where l.entry_id = journal_entries.id)` })
      .from(schema.journalEntries)
      .where(eq(schema.journalEntries.sourceType, "manual"))
      .orderBy(desc(schema.journalEntries.date), desc(schema.journalEntries.code))
      .limit(200),
  ]);
  const ids = entries.map((x) => x.e.id);
  const lines = ids.length ? await db.select().from(schema.journalLines).where(inArray(schema.journalLines.entryId, ids)).orderBy(schema.journalLines.lineNo) : [];
  const reversed = new Set(entries.map((x) => x.e.reversesId).filter(Boolean));
  const name = (id: string) => {
    const a = accounts.find((x) => x.id === id);
    return a ? `${a.code} ${lang === "ar" ? a.nameAr : a.nameEn}` : "";
  };
  const money = (f: number) => formatMoney(f, lang);
  const rev = { delete: J.reverse, confirm: `${J.reverse}?`, cancel: t.common.cancel, saving: t.common.saving };

  return (
    <>
      <PageHeader title={J.title} subtitle={J.subtitle} />
      <div className="grid gap-6 xl:grid-cols-2">
        <section className="card card-pad min-w-0">
          <h2 className="section-title">{J.newTitle}</h2>
          <p className="hint mb-4">{J.hint}</p>
          <ActionForm action={postJournal} hidden={{ lang }} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
              <Field label={J.date} name="date" type="date" required defaultValue={today} />
              <Field label={J.memo} name="memo" required />
            </div>
            <div className="table-wrap">
              <table className="table min-w-[34rem]">
                <thead>
                  <tr>
                    <th>{J.account}</th>
                    <th className="w-28 text-end">{J.debit}</th>
                    <th className="w-28 text-end">{J.credit}</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: 6 }, (_, i) => (
                    <tr key={i}>
                      <td>
                        <select name={`account${i}`} aria-label={`${J.account} ${i + 1}`} className="input" defaultValue="">
                          <option value="">—</option>
                          {accounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.code} {lang === "ar" ? a.nameAr : a.nameEn}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input name={`debit${i}`} aria-label={`${J.debit} ${i + 1}`} className="input num text-end" inputMode="decimal" dir="ltr" placeholder="0.000" />
                      </td>
                      <td>
                        <input name={`credit${i}`} aria-label={`${J.credit} ${i + 1}`} className="input num text-end" inputMode="decimal" dir="ltr" placeholder="0.000" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <SubmitButton className="btn-primary" pendingLabel={t.common.saving}>
              {J.post}
            </SubmitButton>
          </ActionForm>
        </section>
        <section className="card min-w-0">
          <h2 className="section-title border-b border-line px-4 py-3.5 sm:px-6">{J.listTitle}</h2>
          {entries.length === 0 ? (
            <EmptyState icon="revenue" message={J.empty} />
          ) : (
            <ul className="divide-y divide-line">
              {entries.map(({ e, amount }) => (
                <li key={e.id} className="px-4 py-3 sm:px-6">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-medium">
                      <span className="num">{e.code}</span> · <span className="num">{formatDate(e.date, lang)}</span>
                      {e.reversesId && <span className="ms-2 rounded bg-silver-100 px-1.5 py-0.5 text-xs text-muted">{J.reversal}</span>}
                      {reversed.has(e.id) && <span className="ms-2 rounded bg-silver-100 px-1.5 py-0.5 text-xs text-muted">{J.reversed}</span>}
                    </p>
                    <p className="num font-medium">{money(Number(amount))}</p>
                  </div>
                  <p className="auto-dir text-sm text-muted">{e.memo}</p>
                  <ul className="mt-1.5 space-y-0.5 text-sm">
                    {lines
                      .filter((l) => l.entryId === e.id)
                      .map((l) => (
                        <li key={l.id} className={`flex justify-between gap-3 ${l.creditFils > 0 ? "ps-6" : ""}`}>
                          <span>{name(l.accountId)}</span>
                          <span className="num whitespace-nowrap">
                            {l.debitFils > 0 ? `${J.debit} ${money(l.debitFils)}` : `${J.credit} ${money(l.creditFils)}`}
                          </span>
                        </li>
                      ))}
                  </ul>
                  {!e.reversesId && !reversed.has(e.id) && (
                    <div className="mt-1 text-end">
                      <RowDelete action={reverseJournal} hidden={{ lang, id: e.id }} labels={rev} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="border-t border-line px-4 py-3 text-sm text-muted sm:px-6">
            <Link href={`/${lang}/finance/ledger`} className="link">
              {J.all}
            </Link>
          </p>
        </section>
      </div>
    </>
  );
}

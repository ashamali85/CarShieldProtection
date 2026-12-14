import { Suspense } from "react";
import { asc } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { formatDate, formatMoney } from "@/i18n";
import { first, pageContext } from "@/lib/page";
import { todayKuwait } from "@/lib/dates";
import { parsePeriod } from "@/lib/period";
import { periodLabels, periodTitle, pickerYears } from "@/lib/finance-ui";
import { ACCOUNT_TYPES, accountLedger, naturalBalance } from "@/lib/ledger";
import { EmptyState, PageHeader, PageSkeleton } from "@/components/ui";
import { PeriodPicker } from "@/components/finance/period-picker";

export default function LedgerPage(props: PageProps<"/[lang]/finance/ledger">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Ledger {...props} />
    </Suspense>
  );
}

async function Ledger({ params, searchParams }: PageProps<"/[lang]/finance/ledger">) {
  const { lang, t } = await pageContext(params, { perm: "finance.view" });
  const G = t.finance.gl;
  const sp = await searchParams;
  const today = todayKuwait();
  const period = parsePeriod(sp, today, "year");
  const db = await getDb();
  const [accounts, years] = await Promise.all([db.select().from(schema.glAccounts).orderBy(asc(schema.glAccounts.code)), pickerYears(db, +today.slice(0, 4))]);
  const account = accounts.find((a) => a.id === first(sp.account));
  const ledger = account ? await accountLedger(db, account.id, period.from, period.to) : null;
  const name = (a: { nameEn: string; nameAr: string }) => (lang === "ar" ? a.nameAr : a.nameEn);
  const money = (f: number) => formatMoney(f, lang);
  const cell = (f: number) => (f === 0 ? "" : money(f));
  // A balance reads positive on the account's normal side (so a payable shows what is owed, not a minus).
  const bal = (f: number) => money(account ? naturalBalance(account.type, f) : f);
  // Values the account chooser must carry so the period stays as it is.
  const periodFields: Record<string, string> =
    period.kind === "custom" ? { p: "custom", from: period.from, to: period.to } : { p: period.kind, y: String(period.year), m: String(period.month), q: String(period.quarter) };

  return (
    <>
      <PageHeader title={`${G.title}${account ? ` · ${account.code} ${name(account)}` : ""} · ${periodTitle(period, lang)}`} subtitle={G.subtitle} />
      <form method="get" className="no-print mb-3 flex flex-wrap items-end gap-2">
        {Object.entries(periodFields).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <div className="min-w-0 flex-1 sm:max-w-md">
          <label htmlFor="f-account" className="label">
            {G.account}
          </label>
          <select id="f-account" name="account" className="input" defaultValue={account?.id ?? ""}>
            <option value="" disabled>
              {G.choose}
            </option>
            {ACCOUNT_TYPES.map((type) => (
              <optgroup key={type} label={t.finance.coa.types[type]}>
                {accounts
                  .filter((a) => a.type === type)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} · {name(a)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </div>
        <button type="submit" className="btn-secondary">
          {G.show}
        </button>
      </form>
      <PeriodPicker lang={lang} {...period} years={years} labels={periodLabels(t)} keep={account ? { account: account.id } : undefined} />
      <section className="card min-w-0">
        {!ledger ? (
          <EmptyState icon="revenue" message={G.choose} />
        ) : (
          <div className="table-wrap">
            <table className="table min-w-[42rem]">
              <thead>
                <tr>
                  <th>{G.date}</th>
                  <th>{G.entry}</th>
                  <th>{G.description}</th>
                  <th className="text-end">{G.debit}</th>
                  <th className="text-end">{G.credit}</th>
                  <th className="text-end">{G.balance}</th>
                </tr>
              </thead>
              <tbody>
                <tr className="text-muted">
                  <td className="num whitespace-nowrap">{formatDate(period.from, lang)}</td>
                  <td />
                  <td>{G.opening}</td>
                  <td />
                  <td />
                  <td className="num text-end whitespace-nowrap">{bal(ledger.opening)}</td>
                </tr>
                {ledger.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="num whitespace-nowrap">{formatDate(l.date, lang)}</td>
                    <td className="num whitespace-nowrap">
                      <bdi>{l.code}</bdi>
                    </td>
                    <td>
                      {l.memo}
                      {l.lineMemo && <span className="block text-xs text-muted">{l.lineMemo}</span>}
                    </td>
                    <td className="num text-end whitespace-nowrap">{cell(l.debit)}</td>
                    <td className="num text-end whitespace-nowrap">{cell(l.credit)}</td>
                    <td className="num text-end whitespace-nowrap">{bal(l.running)}</td>
                  </tr>
                ))}
                {ledger.lines.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center text-muted">
                      {G.empty}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td className="px-4 py-3" colSpan={5}>
                    {G.closing}
                  </td>
                  <td className="num px-4 py-3 text-end whitespace-nowrap">{bal(ledger.closing)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

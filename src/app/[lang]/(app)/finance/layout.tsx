import { Suspense } from "react";
import { lang as langParam } from "next/root-params";
import { notFound } from "next/navigation";
import { getDictionary, isLocale } from "@/i18n";
import { SectionTabs, SubTabs, TabsView, type SectionTab } from "@/components/section-tabs";
import { can, getCurrentUser } from "@/lib/auth";

/** Reads the session, so it renders inside the Suspense boundary. Settings and the accounting tools are only for people allowed to use them. */
async function Tabs({ tabs, label, settingsHref, accountingHref }: { tabs: SectionTab[]; label: string; settingsHref: string; accountingHref: string }) {
  const user = await getCurrentUser();
  const shown = tabs.filter((x) => (x.href !== settingsHref || can(user, "finance.manage")) && (x.href !== accountingHref || can(user, "finance.accounting")));
  return <SectionTabs tabs={shown} label={label} keepQuery={["p", "y", "m", "q", "from", "to", "account"]} />;
}

export default async function FinanceLayout({ children }: LayoutProps<"/[lang]/finance">) {
  const lang = await langParam();
  if (!isLocale(lang)) notFound();
  const T = getDictionary(lang).finance;
  const base = `/${lang}/finance`;
  const reports: SectionTab[] = [
    { href: `${base}/reports`, label: T.reports.title },
    { href: `${base}/pnl`, label: T.tabs.pnl },
    { href: `${base}/balance-sheet`, label: T.tabs.balanceSheet },
    { href: `${base}/cashflow`, label: T.tabs.cashflow },
    { href: `${base}/receivables`, label: T.tabs.receivables },
    { href: `${base}/stock`, label: T.tabs.stock },
    { href: `${base}/trial-balance`, label: T.tabs.trialBalance },
    { href: `${base}/ledger`, label: T.tabs.ledger },
  ];
  const accounting: SectionTab[] = [
    { href: `${base}/accounting`, label: T.acct.title },
    { href: `${base}/accounts`, label: T.tabs.accounts },
    { href: `${base}/journal`, label: T.tabs.journal },
    { href: `${base}/reconcile`, label: T.tabs.reconcile },
    { href: `${base}/closing`, label: T.tabs.closing },
  ];
  const tabs: SectionTab[] = [
    { href: base, label: T.tabs.dashboard, exact: true },
    { href: `${base}/expenses`, label: T.tabs.expenses },
    { href: `${base}/bills`, label: T.tabs.bills },
    { href: `${base}/contracts`, label: T.tabs.contracts },
    { href: `${base}/money`, label: T.tabs.money },
    { href: `${base}/bank`, label: T.tabs.bank },
    { href: `${base}/partners`, label: T.tabs.partners },
    { href: `${base}/assets`, label: T.tabs.assets },
    { href: `${base}/reports`, label: T.tabs.reports, also: reports.map((x) => x.href) },
    { href: `${base}/accounting`, label: T.tabs.accounting, also: accounting.map((x) => x.href) },
    { href: `${base}/settings`, label: T.tabs.settings },
  ];
  return (
    <>
      <Suspense fallback={<TabsView tabs={tabs} label={T.title} pathname="" />}>
        <Tabs tabs={tabs} label={T.title} settingsHref={`${base}/settings`} accountingHref={`${base}/accounting`} />
        <SubTabs groups={[reports, accounting]} label={T.tabs.reports} />
      </Suspense>
      {children}
    </>
  );
}

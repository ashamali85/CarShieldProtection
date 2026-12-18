import { Suspense } from "react";
import Link from "next/link";
import { pageContext } from "@/lib/page";
import { PageHeader, PageSkeleton } from "@/components/ui";

export default function Page(props: PageProps<"/[lang]/finance/reports">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Hub {...props} />
    </Suspense>
  );
}

async function Hub({ params }: PageProps<"/[lang]/finance/reports">) {
  const { lang, t } = await pageContext(params, { perm: "finance.view" });
  const T = t.finance;
  const base = `/${lang}/finance`;
  const items: { href: string; title: string; desc: string }[] = [
    { href: `${base}/pnl`, title: T.tabs.pnl, desc: T.reports.pnlDesc },
    { href: `${base}/balance-sheet`, title: T.tabs.balanceSheet, desc: T.reports.balanceDesc },
    { href: `${base}/cashflow`, title: T.tabs.cashflow, desc: T.reports.cashDesc },
    { href: `${base}/receivables`, title: T.reports.arTitle, desc: T.reports.receivablesDesc },
    { href: `${base}/bills`, title: T.tabs.bills, desc: T.reports.payablesDesc },
    { href: `${base}/stock`, title: T.tabs.stock, desc: T.reports.stockDesc },
    { href: `${base}/trial-balance`, title: T.tabs.trialBalance, desc: T.reports.tbDesc },
    { href: `${base}/ledger`, title: T.tabs.ledger, desc: T.reports.ledgerDesc },
  ];
  return (
    <>
      <PageHeader title={T.reports.title} subtitle={T.reports.subtitle} />
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((x) => (
          <li key={x.href}>
            <Link href={x.href} className="card card-pad block h-full transition-colors hover:border-brand-600">
              <span className="block font-semibold text-ink">{x.title}</span>
              <span className="mt-1 block text-sm text-muted">{x.desc}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

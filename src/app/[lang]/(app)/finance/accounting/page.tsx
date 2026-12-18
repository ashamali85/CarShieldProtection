import { Suspense } from "react";
import Link from "next/link";
import { pageContext } from "@/lib/page";
import { PageHeader, PageSkeleton } from "@/components/ui";

export default function Page(props: PageProps<"/[lang]/finance/accounting">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Hub {...props} />
    </Suspense>
  );
}

async function Hub({ params }: PageProps<"/[lang]/finance/accounting">) {
  const { lang, t } = await pageContext(params, { perm: "finance.accounting" });
  const T = t.finance;
  const base = `/${lang}/finance`;
  const items: { href: string; title: string; desc: string }[] = [
    { href: `${base}/accounts`, title: T.tabs.accounts, desc: T.acct.coaDesc },
    { href: `${base}/journal`, title: T.tabs.journal, desc: T.acct.journalDesc },
    { href: `${base}/reconcile`, title: T.tabs.reconcile, desc: T.acct.reconcileDesc },
    { href: `${base}/closing`, title: T.tabs.closing, desc: T.acct.closingDesc },
  ];
  return (
    <>
      <PageHeader title={T.acct.title} subtitle={T.acct.subtitle} />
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

"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ValuePoint } from "@/lib/investments";
import { balanceTotal, NO_TOTAL_TITLE } from "./account-totals";

export type Account = {
  id: string;
  name: string;
  kind?: string;
  balance_cents: number;
  balance_source?: string;
  balance_complete?: boolean;
  balance_estimated?: boolean;
  color?: string;
};
const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const Amount = ({ c }: { c: number | null }) =>
  c === null ? (
    <span className="shrink-0 text-muted" title={NO_TOTAL_TITLE}>
      —
    </span>
  ) : (
    <span className={`shrink-0 tabular-nums ${c < 0 ? "text-rose-400" : ""}`}>
      {dollars.format(c / 100)}
    </span>
  );

const paths: Record<string, ReactNode> = {
  // a wallet, so checking does not look like the credit card below it
  checking: (
    <>
      <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3" />
      <path d="M21 9h-5a3 3 0 0 0 0 6h5Z" />
      <circle cx="16.5" cy="12" r=".5" fill="currentColor" />
    </>
  ),
  savings: <path d="M4 10h16M6 10v9m6-9v9m6-9v9M3 21h18M3 7l9-4 9 4Z" />,
  credit: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 9h18M7 15h2" />
    </>
  ),
  investment: <path d="M4 20V4m0 16h16M7 15l5-5 4 3 5-8" />,
};

export function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
export const GroupIcon = ({ group }: { group: string }) => (
  <Icon>{paths[group] ?? <path d="M4 7h16v13H4zM7 4h10" />}</Icon>
);

// Compact account list: groups with totals, the open account highlighted, grand total at the bottom.
// One scroll area holds every group, hidden accounts included; only the Total line sits outside it, pinned at the bottom.
export type AccountGroup = { label: string; key: string; accounts: Account[]; hidden?: boolean };
export function AccountNav({
  groups,
  netWorth,
}: {
  groups: AccountGroup[];
  netWorth?: ValuePoint;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const active =
    pathname === "/" || pathname === "/investments"
      ? params.get("account") ||
        params.get("group") ||
        (pathname === "/investments" ? "investment" : "all")
      : null;
  const href = (a: Account) =>
    a.kind === "investment" ? `/investments?account=${a.id}` : `/?account=${a.id}`;
  const row = (selected: boolean) =>
    `flex items-center min-h-11 gap-2 rounded-sm px-[10px] py-2 lg:min-h-6 text-sm lg:py-[3px] lg:text-[13px] lg:leading-[18px] ${selected ? "bg-card-hover text-foreground" : "hover:bg-card-hover/60"}`;
  const accountRow = (a: Account) => (
    <li key={a.id}>
      <Link
        href={href(a)}
        aria-current={active === a.id ? "page" : undefined}
        className={row(active === a.id)}
      >
        <span className="min-w-0 flex-1 truncate" title={a.name}>
          {a.color && (
            <span aria-hidden="true" className="ui-card-dot" style={{ background: a.color }} />
          )}
          {a.name}
        </span>
        {a.balance_source === "activity" ? (
          <span className="shrink-0 text-xs text-muted">
            Activity {dollars.format(a.balance_cents / 100)}
          </span>
        ) : a.balance_source === "unknown" ? (
          <span className="shrink-0 text-xs text-muted">Unknown</span>
        ) : a.balance_estimated ? (
          <span className="shrink-0 text-xs text-muted">
            Estimated {dollars.format(a.balance_cents / 100)}
          </span>
        ) : (
          <Amount c={a.balance_cents} />
        )}
      </Link>
    </li>
  );
  return (
    <nav aria-label="Accounts" className="flex h-full min-h-0 flex-1 flex-col gap-2">
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain pb-1 *:shrink-0">
        <Link
          href="/"
          aria-current={active === "all" ? "page" : undefined}
          className={row(active === "all")}
        >
          <span className="flex flex-1 items-center gap-3 font-medium">
            <span className="text-muted lg:hidden">
              <Icon>
                <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
              </Icon>
            </span>
            All transactions
          </span>
        </Link>
        {groups
          .filter((g) => !g.hidden)
          .map((g) => (
            <section key={g.label}>
              <h2>
                <Link
                  href={g.key === "investment" ? "/investments" : `/?group=${g.key}`}
                  aria-current={active === g.key ? "page" : undefined}
                  className={`flex min-h-11 items-center justify-between gap-2 rounded-sm px-[10px] py-2 text-sm font-semibold lg:min-h-7 lg:py-1 lg:text-[13px] lg:leading-[18px] ${active === g.key ? "bg-card-hover" : "hover:bg-card-hover/60"}`}
                >
                  <span className="flex items-center gap-3 lg:contents">
                    <span className="text-muted lg:hidden">
                      <GroupIcon group={g.key} />
                    </span>
                    <span>{g.label}</span>
                  </span>
                  <span className="flex items-center gap-1">
                    <Amount c={balanceTotal(g.accounts)} />
                    <svg
                      viewBox="0 0 24 24"
                      className="size-4 text-muted lg:hidden"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="m9 6 6 6-6 6" />
                    </svg>
                  </span>
                </Link>
              </h2>
              <ul>{g.accounts.map(accountRow)}</ul>
            </section>
          ))}
        {groups
          .filter((g) => g.hidden)
          .map((g) => (
            <details key={g.label} className="mt-1 border-t border-line/60 pt-1 text-muted">
              <summary className="min-h-11 cursor-pointer px-2 py-2 text-sm font-medium lg:min-h-7 lg:py-1 lg:text-[13px] lg:leading-[18px]">
                {g.label} ({g.accounts.length})
              </summary>
              <ul className="mt-1">{g.accounts.map(accountRow)}</ul>
            </details>
          ))}
      </div>
      <Link
        href="/net-worth"
        aria-current={pathname === "/net-worth" ? "page" : undefined}
        className={`flex min-h-11 items-center justify-between rounded-sm border-t border-line/70 px-2 shrink-0 pt-3 pb-1 text-sm font-semibold lg:min-h-0 hover:bg-card-hover/60 ${pathname === "/net-worth" ? "bg-card-hover" : ""}`}
      >
        <span>Total</span>
        <Amount
          c={
            netWorth?.value_cents ??
            balanceTotal(groups.filter((g) => !g.hidden).flatMap((g) => g.accounts))
          }
        />
      </Link>
    </nav>
  );
}

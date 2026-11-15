import Link from "next/link";
import { PageHeader, SegmentedControl } from "@/components/ui";
import { SyncControl, SyncControlFallback, startSyncLookup } from "@/components/sync-control";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { accountBalances, db, likeEscape, must } from "@/lib/supabase";
import { addDays, fmt, today } from "@/lib/money";
import { nextFeeDate } from "@/lib/periods";
import { TransactionRows } from "@/components/transaction-rows";
import { LEDGER_PLAIN, linkedMoney, withAccountNames } from "@/lib/ledger-rows";
import { GROUPS } from "@/lib/accounts";
import { Categories } from "@/components/categories";
import { AddShortcut, LedgerSearch } from "@/components/ledger-search";
import { paymentWorkflow } from "@/lib/payments";
import { RememberLedgerBanner } from "@/components/page-placeholder";
import { linkSuggestions } from "@/lib/link-suggest";
import { z } from "zod";

type Attention = {
  payments: { name: string; cents: number; due: string }[];
  closed: { id: string; name: string; closes_on: string }[];
  fees: { name: string; cents: number | null; on: string }[];
};
const NONE: Attention = { payments: [], closed: [], fees: [] };
const month = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleString("en-US", { month: "short" });

async function upcoming(supabase: Awaited<ReturnType<typeof db>>): Promise<Attention> {
  const now = today();
  const [cards, bills] = await Promise.all([
    supabase
      .from("cards")
      .select("name,annual_fee_cents,fee_date")
      .is("closed_on", null)
      .not("fee_date", "is", null)
      .then(must),
    paymentWorkflow(supabase),
  ]);
  return {
    payments: [...bills.unresolved, ...bills.current]
      .filter((s) => s.remaining_cents > 0)
      .sort((a, b) => a.due_on.localeCompare(b.due_on))
      .map((s) => ({ name: s.account_name, cents: s.remaining_cents, due: s.due_on })),
    closed: bills.upcoming
      .filter((u) => u.closed)
      .map((u) => ({ id: u.account_id, name: u.account_name, closes_on: u.closes_on })),
    fees: cards
      .map((c) => ({ ...c, next: nextFeeDate(now, c.fee_date!) }))
      .filter((c) => Date.parse(c.next) - Date.parse(now) <= 30 * 864e5)
      .map((c) => ({ name: c.name, cents: c.annual_fee_cents, on: c.next })),
  };
}
const attentionCount = (a: Attention) => a.payments.length + a.closed.length + a.fees.length;

const day = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleString("en-US", { month: "short", day: "numeric" });
const Item = ({
  href,
  title,
  caption,
  value,
  alert,
  soon,
}: {
  href: string;
  title: string;
  caption: string;
  value?: string;
  alert?: boolean;
  soon?: boolean;
}) => (
  <Link href={href} className="group-row">
    <span className="min-w-0 flex-1">
      <span className="block truncate">{title}</span>
      <span
        className={`block truncate text-xs ${alert ? "text-rose-400" : soon ? "ui-attention" : "text-muted"}`}
      >
        {caption}
      </span>
    </span>
    {value && <span className="shrink-0 tabular-nums">{value}</span>}
  </Link>
);

function Upcoming({ attention: { payments, closed, fees } }: { attention: Attention }) {
  if (!payments.length && !closed.length && !fees.length) return null;
  const now = today(),
    overdue = payments.filter((p) => p.due < now).length;
  const summary = [
    payments.length &&
      (overdue
        ? `${overdue} payment${overdue > 1 ? "s" : ""} overdue`
        : payments.length === 1
          ? `1 payment due ${day(payments[0].due)}`
          : `${payments.length} payments due · next ${day(payments[0].due)}`),
    closed.length && `${closed.length} statement${closed.length > 1 ? "s" : ""} to add`,
    fees.length && `${fees.length} card fee${fees.length > 1 ? "s" : ""} soon`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <details className="group group-list mb-2">
      <summary className="group-row cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 truncate">{summary}</span>
        <span aria-hidden="true" className="disclosure-indicator ml-auto" />
      </summary>
      {payments.map((p) => (
        <Item
          key={`${p.name}${p.due}`}
          href="/cards"
          title={`Pay ${p.name}`}
          caption={`${p.due < now ? "Overdue since" : "Due"} ${day(p.due)}`}
          alert={p.due < now}
          soon={p.due <= addDays(now, 7)}
          value={fmt(p.cents)}
        />
      ))}
      {closed.length === 1 ? (
        <Item
          href={`/cards?card=${closed[0].id}#add`}
          title={`Add ${month(closed[0].closes_on)} statement balance`}
          caption={closed[0].name}
        />
      ) : (
        closed.length > 1 && (
          <Item
            href="/cards"
            title={`${closed.length} statements closed: add balances`}
            caption={closed.map((c) => c.name).join(", ")}
          />
        )
      )}
      {fees.map((f) => (
        <Item
          key={f.name}
          href="/cards"
          title={`${f.name} annual fee`}
          caption={day(f.on)}
          value={f.cents == null ? undefined : fmt(f.cents)}
        />
      ))}
    </details>
  );
}

export default async function Transactions({ searchParams }: PageProps<"/">) {
  const {
    q = "",
    account: requestedAccount = "",
    group = "",
    page = "0",
    transfers = "",
    view: requestedView = "",
  } = (await searchParams) as Record<string, string | undefined>;
  const account = z.uuid().safeParse(requestedAccount).success ? requestedAccount : "";
  if (requestedView === "review")
    redirect(`/?${new URLSearchParams({ q, account, group, transfers, view: "uncategorized" })}`);
  const view = requestedView === "uncategorized" ? requestedView : "";
  const limit = 100;
  const offset = Math.max(0, Math.floor(Number(page) || 0)) * limit;
  const lastSync = startSyncLookup(account || undefined);
  const groupDef = GROUPS.find(([, kinds]) => kinds.join(",") === group);
  const supabase = await db();
  const scoped = groupDef
    ? must(
        await supabase
          .from("accounts")
          .select("id")
          .in("kind", [...groupDef[1]])
          .eq("hidden", false),
      ).map((a) => a.id)
    : null;
  function register(mode: string, countOnly = false) {
    // the uncategorized filter lives in a view (same columns), so no list of ids has to travel in the URL
    let query = supabase
      .from(
        (mode === "uncategorized"
          ? "uncategorized_transactions"
          : "transactions") as "transactions",
      )
      .select(LEDGER_PLAIN, countOnly ? { count: "exact", head: true } : undefined);
    if (q.startsWith("tag:")) query = query.contains("tags", [q.slice(4).trim()]);
    else if (q) query = query.ilike("search", `%${likeEscape(q)}%`);
    if (account) query = query.eq("account_id", account);
    else if (scoped) query = query.in("account_id", scoped);
    if (!mode && !transfers) query = query.neq("spending_type", "transfer");
    return countOnly
      ? query
      : query
          .order("date", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id")
          .range(offset, offset + limit);
  }
  const fetchedRows = register(view).then(must);
  const money = fetchedRows.then((rows) =>
    Promise.all([
      linkedMoney(supabase, rows.slice(0, limit)),
      // uncategorized money in gets a one-tap guess at the purchase it pays back
      linkSuggestions(
        supabase,
        rows
          .slice(0, limit)
          .filter(
            (t) =>
              t.spending_type !== "income" &&
              (!t.category?.trim() || t.category.trim().toLowerCase() === "uncategorized"),
          ),
      ),
    ] as const),
  );
  const balances = accountBalances();
  // shown only on the unfiltered ledger (an account id that matches nothing still counts as unfiltered)
  const attentionFor: Promise<Attention> = groupDef
    ? Promise.resolve(NONE)
    : account
      ? balances.then((list) => (list.some((a) => a.id === account) ? NONE : upcoming(supabase)))
      : upcoming(supabase);
  const [
    fetched,
    accounts,
    uncategorized,
    [{ moneyBack, paysBack, parentCategory, accountColors, allocations }, links],
    attention,
  ] = await Promise.all([
    fetchedRows,
    balances,
    register("uncategorized", true).then((r) => {
      if (r.error) throw new Error(r.error.message);
      return r.count ?? 0;
    }),
    money,
    attentionFor,
  ]);
  if (view === "uncategorized" && uncategorized === 0) {
    const filters = new URLSearchParams(
      Object.entries({ q, account, group, transfers }).filter(([, value]) => value),
    );
    redirect(filters.size ? `/?${filters}` : "/");
  }
  if (!fetched.length && offset > 0)
    redirect(
      `/?${new URLSearchParams({ q, account, group, transfers, view, page: String(offset / limit - 1) })}`,
    );
  const rows = withAccountNames(fetched.slice(0, limit), accounts);
  const current = accounts.find((a) => a.id === account);

  return (
    <div className="ui-page ui-dashboard">
      <AddShortcut />
      <Suspense fallback={null}>
        <Categories />
      </Suspense>
      {!current && !groupDef && <RememberLedgerBanner lines={attentionCount(attention) ? 1 : 0} />}
      <section className="ledger-page">
        <PageHeader
          title={current?.name ?? groupDef?.[0] ?? "All transactions"}
          summary={
            !current && !groupDef && !q ? (
              uncategorized > 0 ? (
                <>
                  <strong>
                    {uncategorized} transaction{uncategorized === 1 ? "" : "s"}
                  </strong>{" "}
                  still need{uncategorized === 1 ? "s" : ""} a category.
                </>
              ) : (
                <>Every transaction has a category.</>
              )
            ) : undefined
          }
          caption={
            current
              ? current.balance_source === "activity"
                ? `Activity ${fmt(current.balance_cents ?? 0)}`
                : current.balance_source === "unknown"
                  ? "Unknown balance"
                  : `${current.balance_estimated ? "Estimated " : ""}${fmt(current.balance_cents ?? 0)}`
              : undefined
          }
          actions={
            <div className="ui-actions ui-header-controls">
              <LedgerSearch placeholder="Search" label="Search merchant, note, or tag:flagged" />
              {!view && (
                <SegmentedControl
                  label="Show transfers"
                  options={[
                    {
                      label: (
                        <>
                          <span className="ledger-spending-label">Spending</span>
                          <span className="ledger-hide-label">Hide transfers</span>
                        </>
                      ),
                      href: `/?${new URLSearchParams({ q, account, group })}`,
                      selected: !transfers,
                    },
                    {
                      label: "Show transfers",
                      href: `/?${new URLSearchParams({ q, account, group, transfers: "1" })}`,
                      selected: !!transfers,
                    },
                  ]}
                />
              )}
              <Suspense fallback={<SyncControlFallback />}>
                <SyncControl
                  accountId={account || undefined}
                  accountName={current?.name ?? undefined}
                  lastSync={lastSync}
                />
              </Suspense>
              <Link href="/add" className="ui-button" title="Add transaction (N)">
                + Add
              </Link>
            </div>
          }
        />
        {uncategorized > 0 && (
          <div className="mt-3">
            <nav aria-label="Transaction filters" className="seg ui-ledger-filters">
              {[
                ["", "All"],
                ["uncategorized", `Uncategorized (${uncategorized})`],
              ].map(([value, label]) => (
                <Link
                  key={value}
                  href={{
                    query: { q, account, group, transfers, ...(value ? { view: value } : {}) },
                  }}
                  aria-current={view === value ? "page" : undefined}
                >
                  {label}
                </Link>
              ))}
            </nav>
          </div>
        )}
        <div className="mt-3">
          <Upcoming attention={attention} />
        </div>
        {rows.length === 0 && (
          <div className="empty mt-4">
            <p>
              {view === "uncategorized" ? "Everything has a category" : "No transactions"}
              {q && ` matching “${q}”`}.
            </p>
            {(q || transfers) && (
              <Link
                className="ui-text-link mx-auto mt-2"
                href={{ query: { account, group, view } }}
              >
                Clear search and filters
              </Link>
            )}
          </div>
        )}
        <TransactionRows
          selectable
          hideAccount={!!current}
          key={JSON.stringify([q, account, group, page, view, transfers])}
          rows={rows}
          moneyBack={moneyBack}
          paysBack={paysBack}
          parentCategory={parentCategory}
          accountColors={accountColors}
          allocations={allocations}
          links={links}
        />
        {(offset > 0 || fetched.length > limit) && (
          <nav aria-label="Pages" className="ui-pager mt-6">
            {offset > 0 && (
              <Link
                href={{ query: { q, account, group, transfers, view, page: offset / limit - 1 } }}
                className="ui-button"
              >
                ← Newer
              </Link>
            )}
            {fetched.length > limit && (
              <Link
                href={{ query: { q, account, group, transfers, view, page: offset / limit + 1 } }}
                className="ui-button"
              >
                Older →
              </Link>
            )}
          </nav>
        )}
      </section>
    </div>
  );
}

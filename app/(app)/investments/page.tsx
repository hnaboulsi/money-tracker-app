import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { all, db, likeEscape, must } from "@/lib/supabase";
import { fmt, fmtSigned, today } from "@/lib/money";
import { portfolioHistory } from "@/lib/investments";
import { netWorth } from "@/lib/net-worth";
import {
  holdingTotals,
  combineHoldings,
  externalInvestmentFlow,
  marketHistory,
} from "@/lib/investment-summary";
import { linkedMoney } from "@/lib/ledger-rows";
import {
  PageHeader,
  GroupedList,
  Row,
  IconTile,
  SegmentedControl,
  Kpi,
  KpiRow,
} from "@/components/ui";
import { AddPanel, EditPanel, LazyDetails, OverflowMenu } from "@/components/disclosure";
import { InvestmentChart } from "@/components/investment-chart";
import { SyncControl, SyncControlFallback, startSyncLookup } from "@/components/sync-control";
import { TransactionRows } from "@/components/transaction-rows";
import { LedgerSearch } from "@/components/ledger-search";
import { Form } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { saveHolding, deleteHolding, renameAccount } from "@/app/actions";
import type { Tables } from "@/lib/database.types";

type Holding = Tables<"holdings">;
const percent = (p: number) => `${p >= 0 ? "+" : "−"}${Math.abs(p).toFixed(2)}%`;

function Gain({ value, basis }: { value: number | null; basis: number | null }) {
  const gain = value != null && basis != null ? value - basis : null;
  return gain == null ? (
    <span className="ui-caption">Cost basis unknown</span>
  ) : (
    <span className={gain >= 0 ? "ui-positive" : "ui-negative"}>
      {fmtSigned(gain)}
      {basis ? ` · ${percent((gain / basis) * 100)}` : ""}
    </span>
  );
}

function HoldingFields({ holding, account }: { holding?: Holding; account: string }) {
  return (
    <>
      <input type="hidden" name="id" value={holding?.id ?? ""} />
      {account && <input type="hidden" name="account_id" value={account} />}
      <label className="label">
        Ticker
        <input name="symbol" defaultValue={holding?.symbol ?? ""} className="input" />
      </label>
      <label className="label">
        Shares
        <input
          name="shares"
          defaultValue={holding?.shares ?? ""}
          inputMode="decimal"
          className="input"
        />
      </label>
      <label className="label">
        Cost basis
        <input
          name="cost_basis"
          defaultValue={
            holding?.cost_basis_cents == null ? "" : (holding.cost_basis_cents / 100).toFixed(2)
          }
          inputMode="decimal"
          className="input"
        />
      </label>
      <label className="label">
        Market value
        <input
          name="market_value"
          defaultValue={
            holding?.market_value_cents == null ? "" : (holding.market_value_cents / 100).toFixed(2)
          }
          inputMode="decimal"
          className="input"
        />
      </label>
      <label className="label">
        Fund name
        <input name="description" defaultValue={holding?.description ?? ""} className="input" />
      </label>
    </>
  );
}

export default async function Investments({ searchParams }: PageProps<"/investments">) {
  const params = await searchParams,
    account = typeof params.account === "string" ? params.account : "",
    view = params.view === "transactions" ? "transactions" : "overview",
    q = typeof params.q === "string" ? params.q : "",
    page = Math.max(0, Math.floor(Number(params.page) || 0));
  const lastSync = startSyncLookup(account || undefined);
  const supabase = await db(),
    now = today();
  const [history, holdings, coverage] = await Promise.all([
    netWorth(),
    supabase
      .from("holdings")
      .select("*")
      .order("market_value_cents", { ascending: false })
      .then(must),
    supabase.from("sync_coverage").select("account_id,coverage_from,request_error").then(must),
  ]);
  const investmentAccounts = history.accounts.filter((a) => a.kind === "investment");
  if (account && !investmentAccounts.some((a) => a.id === account)) notFound();
  const accounts = investmentAccounts.filter((a) => (account ? a.id === account : !a.hidden)),
    ids = accounts.map((a) => a.id!),
    current = accounts.find((a) => a.id === account);
  const chartAccounts = history.historyAccounts.filter(
    (a) => a.kind === "investment" && (!account || a.id === account),
  );
  const selected = holdings.filter((h) => ids.includes(h.account_id)),
    summary = holdingTotals(selected);
  let tx = supabase
    .from("transactions")
    .select(
      "id,date,account_id,amount_cents,memo:display_name,description,note,category,spending_type,refund_of,refund_kind,pending,stale,tags,accounts(name)",
    )
    .in("account_id", ids)
    .order("date", { ascending: false })
    .order("id");
  if (q) tx = tx.ilike("search", `%${likeEscape(q)}%`);
  const fetched =
    view === "transactions" && ids.length ? must(await tx.range(page * 100, page * 100 + 100)) : [];
  const linked = await linkedMoney(supabase, fetched.slice(0, 100));
  const flowRows =
    view === "overview" && ids.length
      ? await all((f, t) =>
          supabase
            .from("transactions")
            .select("id,account_id,date,amount_cents,description,memo,spending_type,category")
            .in("account_id", ids)
            .eq("spending_type", "transfer")
            .eq("pending", false)
            .eq("stale", false)
            .order("date")
            .order("id")
            .range(f, t),
        )
      : [];
  const transfers = flowRows.flatMap((t) => {
    const amount = externalInvestmentFlow(t);
    return typeof amount === "number"
      ? [{ id: t.id, account_id: t.account_id, date: t.date, amount_cents: amount }]
      : [];
  });
  const market = marketHistory(history.snapshots, chartAccounts, transfers),
    points = portfolioHistory(market.rows, market.accounts, now, market.from ?? "");
  const unrecognized = flowRows
    .filter((t) => externalInvestmentFlow(t) === undefined)
    .map((t) => t.date);
  const covered = chartAccounts.map((a) => coverage.find((c) => c.account_id === a.id));
  const coverageFrom = covered.every((c) => c?.coverage_from && !c.request_error)
    ? (covered
        .map((c) => c!.coverage_from!)
        .sort()
        .at(-1) ?? null)
    : null;
  const href = (tab: string) =>
    `/investments?${new URLSearchParams({ ...(account ? { account } : {}), view: tab })}`;
  const combined = account ? selected : combineHoldings(selected),
    listed = selected.reduce((s, h) => s + (h.market_value_cents ?? 0), 0);
  const total = account ? listed : accounts.reduce((s, a) => s + (a.balance_cents ?? 0), 0),
    unlisted = account ? 0 : total - listed;
  const worth = points.at(-1)?.value_cents;
  const summaryLine =
    view === "overview" && worth != null ? (
      <>
        {current ? "This account is" : "Your investments are"} worth <strong>{fmt(worth)}</strong>
        {summary.gain != null && (
          <>
            , with <strong>{fmtSigned(summary.gain)}</strong> in unrealized{" "}
            {summary.gain >= 0 ? "gains" : "losses"} on holdings with a known cost basis
          </>
        )}
        .
      </>
    ) : undefined;
  const percentOfTotal = (value: number | null) =>
    total > 0 ? (Math.max(0, value ?? 0) / total) * 100 : 0;
  const allocationRow = (
    id: string,
    name: string,
    value: number | null,
    detail: { subtitle?: string; shares?: string; caption?: React.ReactNode },
  ) => (
    <Row
      key={id}
      tile={<IconTile name={name} kind="holding" />}
      title={
        <span className="ui-allocation">
          {name}
          <span className="ui-share-track">
            <span style={{ width: `${percentOfTotal(value)}%` }} />
          </span>
        </span>
      }
      subtitle={detail.subtitle}
      note={[detail.shares, `${Math.round(percentOfTotal(value))}%`].filter(Boolean).join(" · ")}
      value={value == null ? "Unknown" : fmt(value)}
      caption={detail.caption}
    />
  );
  return (
    <div className="ui-page ui-dashboard">
      <PageHeader
        title={current?.name ?? "Investments"}
        summary={summaryLine}
        back={account ? { href: "/investments", label: "Investments" } : undefined}
        actions={
          <>
            <Suspense fallback={<SyncControlFallback />}>
              <SyncControl
                accountId={account || undefined}
                accountName={current?.name ?? undefined}
                lastSync={lastSync}
              />
            </Suspense>
            <AddPanel label="+ Add holding">
              <Form closeOnSuccess action={saveHolding} className="ui-form">
                {account ? (
                  <HoldingFields account={account} />
                ) : (
                  <>
                    <label className="label">
                      Account
                      <select required name="account_id" className="input">
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id!}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <HoldingFields account="" />
                  </>
                )}
                <button className="ui-button ui-button-primary">Add holding</button>
              </Form>
            </AddPanel>
            {current && (
              <OverflowMenu>
                <AddPanel label="Rename account">
                  <AutoForm manual action={renameAccount}>
                    <input type="hidden" name="id" value={account} />
                    <label className="label">
                      Account name
                      <input
                        name="name"
                        required
                        defaultValue={current.name ?? ""}
                        className="input"
                      />
                    </label>
                  </AutoForm>
                </AddPanel>
              </OverflowMenu>
            )}
          </>
        }
      />
      <SegmentedControl
        label="Investment view"
        options={[
          { label: "Overview", href: href("overview"), selected: view === "overview" },
          { label: "Transactions", href: href("transactions"), selected: view === "transactions" },
        ]}
      />
      {view === "transactions" ? (
        <>
          <LedgerSearch placeholder="Search merchant or note" />
          <TransactionRows
            selectable
            rows={fetched.slice(0, 100)}
            moneyBack={linked.moneyBack}
            paysBack={linked.paysBack}
            parentCategory={linked.parentCategory}
            accountColors={linked.accountColors}
            allocations={linked.allocations}
          />
          {(page > 0 || fetched.length > 100) && (
            <nav aria-label="Pages" className="ui-pager">
              {page > 0 && (
                <Link
                  className="ui-button"
                  href={`?${new URLSearchParams({ account, view, q, page: String(page - 1) })}`}
                >
                  ← Newer
                </Link>
              )}
              {fetched.length > 100 && (
                <Link
                  className="ui-button"
                  href={`?${new URLSearchParams({ account, view, q, page: String(page + 1) })}`}
                >
                  Older →
                </Link>
              )}
            </nav>
          )}
        </>
      ) : (
        <>
          <InvestmentChart
            points={points}
            asOf={now}
            label={current ? "Account value" : "Portfolio value"}
            transfers={transfers}
            coverageFrom={coverageFrom}
            unrecognized={unrecognized}
            valuesFrom={market.from}
          />
          <KpiRow label="Cost basis and gain">
            <Kpi
              label="Cost basis"
              value={summary.basis == null ? "Unknown" : fmt(summary.basis)}
            />
            <Kpi
              label="Unrealized gain"
              value={summary.gain == null ? "Unknown" : fmtSigned(summary.gain)}
              compare={
                summary.gain == null
                  ? undefined
                  : `${summary.pct == null ? "" : `${percent(summary.pct)} · `}Holdings with a known cost basis`
              }
              valueTone={
                summary.gain == null || summary.gain === 0
                  ? "neutral"
                  : summary.gain > 0
                    ? "good"
                    : "bad"
              }
            />
          </KpiRow>
          {summary.known > 0 && (
            <p className="ui-caption">
              Holdings with a known cost basis are worth {fmt(summary.known_value_cents)} · Cost
              basis known for every holding in {summary.completeAccounts} of {summary.accounts}{" "}
              accounts
            </p>
          )}
          {(account ? combined.length > 1 : combined.length > 0 || unlisted > 0) && (
            <GroupedList title={account ? "Allocation" : "Holdings"}>
              {combined.map((h) =>
                allocationRow(h.id, h.symbol || h.description || "Holding", h.market_value_cents, {
                  subtitle:
                    h.cost_basis_cents == null ? undefined : `Cost ${fmt(h.cost_basis_cents)}`,
                  shares: h.shares == null ? undefined : `${Number(h.shares).toFixed(2)} shares`,
                  caption: <Gain value={h.market_value_cents} basis={h.cost_basis_cents} />,
                }),
              )}
              {unlisted > 0 &&
                allocationRow("unlisted", "Other", unlisted, { subtitle: "No holding listed" })}
            </GroupedList>
          )}
          {account && (
            <GroupedList title="Holdings">
              {selected.map((h) => (
                <LazyDetails
                  key={h.id}
                  summary={
                    <Row
                      tile={
                        <IconTile name={h.symbol || h.description || "Holding"} kind="holding" />
                      }
                      title={<strong>{h.symbol || "Holding"}</strong>}
                      subtitle={h.description}
                      note={
                        [
                          h.cost_basis_cents == null ? "" : `Cost ${fmt(h.cost_basis_cents)}`,
                          h.shares == null ? "" : `${Number(h.shares).toFixed(2)} shares`,
                        ]
                          .filter(Boolean)
                          .join(" · ") || undefined
                      }
                      value={h.market_value_cents == null ? "Unknown" : fmt(h.market_value_cents)}
                      caption={<Gain value={h.market_value_cents} basis={h.cost_basis_cents} />}
                      trailing
                    />
                  }
                >
                  <EditPanel
                    form={
                      <AutoForm manual action={saveHolding} className="ui-form">
                        <HoldingFields holding={h} account={account} />
                      </AutoForm>
                    }
                    actions={
                      <OverflowMenu>
                        <Form action={deleteHolding}>
                          <input type="hidden" name="id" value={h.id} />
                          <button className="ui-destructive">Remove holding</button>
                        </Form>
                      </OverflowMenu>
                    }
                  >
                    <p className="ui-caption">{h.shares} shares</p>
                  </EditPanel>
                </LazyDetails>
              ))}
            </GroupedList>
          )}
        </>
      )}
    </div>
  );
}

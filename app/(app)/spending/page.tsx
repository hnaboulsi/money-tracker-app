import { PeriodMenu } from "@/components/period-menu";
import Link from "next/link";
import { redirect } from "next/navigation";
import { periodNav } from "@/lib/period-nav";
import { SpendingChart } from "@/components/spending-chart";
import { AccountPicker } from "@/components/spending-filters";
import { BiggestPurchases, SpendingHero } from "@/components/spending-hero";
import { spendingColor, biggestPurchases } from "@/lib/spending-presentation";
import {
  categoryChanges,
  adjacentPeriod,
  fullyRefunded,
  spendingOverview,
  monthSummaries,
  spendingPace,
} from "@/lib/spending-overview";
import { db, maybe, must } from "@/lib/supabase";
import { fmt, today } from "@/lib/money";
import { PaceChart } from "@/components/pace-chart";
import { monthRange } from "@/lib/spending";
import { createHash } from "node:crypto";
import { Categories } from "@/components/categories";
import { SpendingCategories } from "@/components/spending-categories";
import { SpendingPending } from "@/components/spending-pending";
import { detailKey, parseSelection } from "@/lib/spending-detail";
import { loadSpendingDetail } from "@/lib/spending-detail-load";

export default async function Spending({ searchParams }: PageProps<"/spending">) {
  const params = await searchParams;
  const month = typeof params.month === "string" ? params.month : today().slice(0, 7);
  if (
    typeof params.category === "string" &&
    params.category.split(":")[0].toLowerCase() === "personal income"
  )
    redirect("/");
  const gross = params.basis === "gross";
  const keep = gross ? { basis: "gross" } : {};
  try {
    monthRange(month);
  } catch {
    return (
      <p role="alert">
        Choose a valid month.{" "}
        <Link className="text-accent underline" href="/spending">
          Current month
        </Link>
      </p>
    );
  }
  const account = typeof params.account === "string" ? params.account : "";
  // Load rows on the server when a URL already opens the Spending drill-down.
  const selection = parseSelection(
    typeof params.category === "string" ? params.category : "",
    typeof params.exact === "string" ? params.exact : "",
    typeof params.credits === "string" ? params.credits : "",
  );
  const supabase = await db();
  const isYear = month.length === 4;
  const now = today();
  const nav = periodNav(month, isYear ? now.slice(0, 4) : now.slice(0, 7));
  if (nav.period !== month)
    redirect(
      `/spending?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter((e): e is [string, string] => typeof e[1] === "string")), month: nav.period })}`,
    );
  const periods = [
    [now.slice(0, 7), "This month"],
    [adjacentPeriod(now.slice(0, 7), -1), "Last month"],
    [now.slice(0, 4), "This year"],
    [String(Number(now.slice(0, 4)) - 1), "Last year"],
  ];
  const [overview, accounts, detail, settings] = await Promise.all([
    spendingOverview(supabase, month, account, gross, now.slice(0, 7)),
    supabase.from("accounts").select("id, name").eq("hidden", false).order("name").then(must),
    selection ? loadSpendingDetail(supabase, month, selection.group, account, gross) : null,
    supabase.from("app_settings").select("refunds_in_purchase_month").maybeSingle().then(maybe),
  ]);
  const data = overview.current,
    prev = overview.previous;
  const label = (period: string) =>
    period.length === 4
      ? period
      : new Date(`${period}-15T00:00:00Z`).toLocaleDateString("en-US", {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        });
  const short = (period: string) =>
    period.length === 4
      ? period
      : new Date(`${period}-15T00:00:00Z`).toLocaleDateString("en-US", {
          month: "long",
          timeZone: "UTC",
        });
  const median = overview.median_cents;
  const colors = Object.fromEntries(
    data.groups.map((g) => [g.category, spendingColor(g.category)]),
  );
  const pace = spendingPace(data.entries, prev.entries, month, overview.previous_period, now);
  const purchaseIds = [
    ...new Set(data.entries.filter((e) => e.spent_cents > 0 && !e.refund_of).map((e) => e.id)),
  ];
  const fullyOffset =
    !gross && purchaseIds.length
      ? await fullyRefunded(
          supabase,
          purchaseIds,
          settings?.refunds_in_purchase_month === false ? monthRange(month).end : null,
        )
      : new Set<string>();
  const biggest = biggestPurchases(data.entries, fullyOffset);
  const previousShort =
    overview.previous_period.length === 4
      ? overview.previous_period
      : new Date(`${overview.previous_period}-15T12:00:00Z`).toLocaleDateString("en-US", {
          month: "short",
          timeZone: "UTC",
        });
  // The sentence under the total: how it compares with the period before.
  const periodName = short(month),
    unit = isYear ? "year" : "month",
    gap = Math.abs(pace.delta);
  const against = pace.inProgress
    ? isYear
      ? `this point in ${previousShort}`
      : `${previousShort} 1–${pace.day}`
    : short(overview.previous_period);
  const direction = pace.delta > 0 ? "more" : "less";
  const versus =
    pace.delta === 0 ? `The same as ${against}` : `${fmt(gap)} ${direction} than ${against}`;
  const months = overview.median_months.length;
  return (
    <SpendingPending>
      <div className="spending-page">
        <header className="sp-header">
          <h1>Spending</h1>
          <div className="sp-controls">
            <nav aria-label="Choose spending period" className="sp-period-control">
              <Link
                className="sp-chevron"
                aria-label={`Previous ${isYear ? "year" : "month"}`}
                href={{
                  pathname: "/spending",
                  query: { ...keep, month: nav.previous, ...(account ? { account } : {}) },
                }}
              >
                ‹
              </Link>
              <PeriodMenu key={month}>
                <summary className="sp-control list-none">
                  {label(month)}
                  <span aria-hidden="true" className="disclosure-indicator" />
                </summary>
                <div className="sp-period-pop pop max-lg:[--pop-origin:top_left]">
                  <nav aria-label="Quick periods">
                    {periods.map(([period, text]) => (
                      <Link
                        key={period}
                        href={{
                          pathname: "/spending",
                          query: { ...keep, month: period, ...(account ? { account } : {}) },
                        }}
                        aria-current={period === month ? "true" : undefined}
                      >
                        {text}
                      </Link>
                    ))}
                  </nav>
                  <form>
                    <input type="hidden" name="account" value={account} />
                    {gross && <input type="hidden" name="basis" value="gross" />}
                    <label>
                      Month
                      <input
                        type="month"
                        name="month"
                        required
                        max={now.slice(0, 7)}
                        defaultValue={isYear ? now.slice(0, 7) : month}
                      />
                    </label>
                    <button type="submit">Go</button>
                  </form>
                  <form>
                    <input type="hidden" name="account" value={account} />
                    {gross && <input type="hidden" name="basis" value="gross" />}
                    <label>
                      Year
                      <input
                        type="number"
                        name="month"
                        required
                        min="1900"
                        max={now.slice(0, 4)}
                        defaultValue={month.slice(0, 4)}
                      />
                    </label>
                    <button type="submit">Go</button>
                  </form>
                </div>
              </PeriodMenu>
              {nav.next ? (
                <Link
                  className="sp-chevron"
                  aria-label={`Next ${isYear ? "year" : "month"}`}
                  href={{
                    pathname: "/spending",
                    query: { ...keep, month: nav.next, ...(account ? { account } : {}) },
                  }}
                >
                  ›
                </Link>
              ) : (
                <span className="sp-chevron" aria-disabled="true">
                  ›
                </span>
              )}
            </nav>
            <AccountPicker month={month} account={account} gross={gross} accounts={accounts} />
            <nav aria-label="Spending basis" className="sp-basis">
              <Link
                href={{ pathname: "/spending", query: { month, ...(account ? { account } : {}) } }}
                aria-current={!gross ? "true" : undefined}
              >
                Net
              </Link>
              <Link
                href={{
                  pathname: "/spending",
                  query: { month, basis: "gross", ...(account ? { account } : {}) },
                }}
                aria-current={gross ? "true" : undefined}
              >
                Before refunds
              </Link>
            </nav>
          </div>
        </header>
        <div className="sp-top-row spending-data">
          <div className="min-w-0">
            <SpendingHero
              account={account}
              gross={gross}
              total={data.total_cents}
              period={month}
              comparison={versus}
              changes={categoryChanges(data.entries, prev.entries, pace)}
            >
              <PaceChart
                entries={data.entries.map((e) => ({
                  date: e.date,
                  key: e.entry_id,
                  name: e.display_name,
                  cents: e.spent_cents,
                  category: e.category,
                  href:
                    e.entry_kind === "wallet_use"
                      ? "/wallet"
                      : "/t/" +
                        (["external_share", "bank_repayment", "cash_repayment"].includes(
                          e.entry_kind,
                        )
                          ? (e.refund_of ?? e.id)
                          : e.id),
                }))}
                complete={!pace.inProgress}
                months={isYear ? monthSummaries(data.entries, prev.entries, month, now) : []}
                query={{ ...(account && { account }), ...(gross && { basis: "gross" }) }}
                key={month + account + gross}
                current={pace.currentSeries}
                prior={pace.priorSeries}
              />
            </SpendingHero>
          </div>
          <section className="sp-card sp-category-card" aria-label="Category breakdown">
            <h2>Categories</h2>
            {!data.groups.some((g) => g.spent_cents !== 0) && (
              <p className="sp-secondary">No posted spending in {label(month)}.</p>
            )}
            <SpendingCategories
              key={`${month}:${account}:${gross}`}
              groups={data.groups}
              previous={prev.groups}
              colors={colors}
              month={month}
              account={account}
              gross={gross}
              periodLabel={label(month)}
              previousLabel={short(overview.previous_period)}
              stamp={createHash("sha1").update(JSON.stringify(data.entries)).digest("base64url")}
              initial={
                selection && detail
                  ? { key: detailKey(month, account, gross, selection.group), detail }
                  : null
              }
            />
          </section>
        </div>
        <div className="sp-bottom">
          <section className="sp-card sp-history-card spending-data" aria-label="Spending history">
            <h2>{isYear ? "Monthly spending" : "Last 6 months"}</h2>
            {median != null && (
              <p className="my-2 text-sm text-muted">
                Monthly median <strong className="text-foreground">{fmt(median)}</strong> ·{" "}
                {isYear
                  ? `${months} complete month${months === 1 ? "" : "s"} in ${month}`
                  : `${months} months before ${periodName}`}
              </p>
            )}
            <SpendingChart
              history={overview.history}
              selected={month}
              account={account}
              gross={gross}
              median={median}
              currentMonth={now.slice(0, 7)}
            />
          </section>
          <BiggestPurchases biggest={biggest} unit={unit} />
        </div>
        <Categories />
      </div>
    </SpendingPending>
  );
}

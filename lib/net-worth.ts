import { cache } from "react";
import { portfolioHistory, type BalanceSnapshot } from "./investments";
import { calculatedBalances, dailyFrom, monthEnd, monthStart, type Posted } from "./net-worth-days";
import { accountBalances, all, db, must, type Db } from "./supabase";
import { today, dateIn } from "./money";

// Shared by the chart, dated breakdown and navigation total. Reads only; preserves the saved financial records.
export const netWorth = cache(async (history = true) =>
  loadNetWorth(await db(), await accountBalances(), history),
);

// MCP calls this with its own client; it has no session cookies.
export async function loadNetWorth(
  supabase: Db,
  accounts: Awaited<ReturnType<typeof accountBalances>>,
  history = true,
) {
  const asOf = today();
  const historicalOnly = accounts.filter((a) => !a.balance_complete).map((a) => a.id!);
  const [dates, snapshots] = await Promise.all([
    supabase.from("accounts").select("id,balance_at").then(must),
    history || historicalOnly.length
      ? all((f, t) => {
          let query = supabase
            .from("investment_snapshots")
            .select("account_id,date,value_cents,estimated,source")
            .lte("date", asOf);
          if (!history) query = query.in("account_id", historicalOnly);
          return query.order("date").order("id").range(f, t);
        })
      : [],
  ]);
  const historicalIds = new Set(snapshots.map((s) => s.account_id));
  // Hidden bookkeeping placeholders with no balance history are not financial accounts. Visible unknown accounts remain explicit gaps.
  const included = accounts.filter(
    (a) => historicalIds.has(a.id!) || a.balance_complete || !a.hidden,
  );
  const balanceDates = new Map(dates.map((a) => [a.id, a.balance_at]));
  const historyAccounts = included.map((a) => ({
    ...a,
    id: a.id!,
    estimated: !!a.balance_estimated,
    balance_complete: !!a.balance_complete,
    balance_date: balanceDates.get(a.id!) ? dateIn(new Date(balanceDates.get(a.id!)!)) : asOf,
  }));
  const settled = await settledFrom(supabase, historyAccounts, snapshots);
  const points = portfolioHistory(
    snapshots,
    historyAccounts.map((a) => ({ ...a, settled_from: settled.get(a.id) ?? null })),
    asOf,
  );
  return { accounts: included, snapshots, historyAccounts, settled, points };
}

// Net worth on chosen dates. Days that only have month-end balances are worked out from what posted, never saved.
export async function netWorthOn(dates: string[]) {
  const [loaded, supabase] = await Promise.all([netWorth(), db()]);
  return loadNetWorthOn(supabase, loaded, dates);
}

// Shared by the page and MCP.
export async function loadNetWorthOn(
  supabase: Db,
  {
    snapshots,
    historyAccounts,
    settled,
  }: Pick<Awaited<ReturnType<typeof loadNetWorth>>, "snapshots" | "historyAccounts" | "settled">,
  dates: string[],
) {
  const between = dates.filter((d) => d !== monthEnd(d));
  const from = between.length ? monthStart(between[0]) : "9999-12-31";
  const firsts = new Map(snapshots.toReversed().map((s) => [s.account_id, s.date]));
  const early = [...firsts].filter(([, first]) => dates[0] < first);
  const ids = [
    ...new Set(
      [...dailyFrom(snapshots), ...early]
        .filter(([, start]) => between[0] < start)
        .map(([id]) => id),
    ),
  ];
  const rows = () =>
    supabase
      .from("transactions")
      .select("account_id,date,amount_cents,category")
      .eq("pending", false)
      .eq("stale", false)
      .order("date")
      .order("id");
  const posted: Posted[] = (
    await Promise.all([
      ids.length
        ? all((f, t) =>
            rows()
              .in("account_id", ids)
              .gte("date", from)
              .lte("date", monthEnd(between.at(-1)!))
              .range(f, t),
          )
        : [],
      early.length
        ? all((f, t) =>
            rows()
              .lt("date", from)
              .or(early.map(([id, first]) => `and(account_id.eq.${id},date.lt.${first})`).join(","))
              .range(f, t),
          )
        : [],
    ])
  ).flat();
  return portfolioHistory(
    [...snapshots, ...calculatedBalances(snapshots, historyAccounts, posted, dates)],
    historyAccounts.map((a) => ({ ...a, settled_from: settled.get(a.id) ?? null })),
    today(),
    "",
    dates,
  );
}

// First posted transaction of each account.
export async function firstPosted(ids: string[], client?: Db) {
  const supabase = client ?? (await db());
  const rows = await Promise.all(
    ids.map(async (id) =>
      must(
        await supabase
          .from("transactions")
          .select("account_id,date")
          .eq("account_id", id)
          .eq("pending", false)
          .eq("stale", false)
          .order("date")
          .limit(1),
      ),
    ),
  );
  return new Map(rows.flat().map((r) => [r.account_id, r.date]));
}

// Accounts whose latest reading is $0 with nothing posted since (closed or emptied accounts): from that reading on, their
// balance is known rather than estimated, however long ago it was. Returns each one's reading date.
async function settledFrom(
  supabase: Db,
  accounts: {
    id: string;
    balance_cents: number | null;
    balance_complete: boolean;
    balance_date: string;
  }[],
  snapshots: BalanceSnapshot[],
) {
  const latest = new Map<string, { date: string; value: number }>();
  for (const s of snapshots) {
    const prior = latest.get(s.account_id);
    if (!prior || s.date > prior.date)
      latest.set(s.account_id, { date: s.date, value: s.value_cents });
  }
  const zero = new Map<string, string>();
  for (const a of accounts) {
    const snap = latest.get(a.id);
    const reading =
      a.balance_complete && a.balance_cents != null && !(snap && snap.date > a.balance_date)
        ? { date: a.balance_date, value: a.balance_cents }
        : snap;
    if (reading?.value === 0) zero.set(a.id, reading.date);
  }
  // anything posted after an account's $0 reading means it's moved since; the same rows the balances count (posted, not stale)
  const moved = await Promise.all(
    [...zero].map(async ([id, date]) =>
      must(
        await supabase
          .from("transactions")
          .select("account_id")
          .eq("account_id", id)
          .gt("date", date)
          .eq("pending", false)
          .eq("stale", false)
          .limit(1),
      ).length > 0
        ? id
        : null,
    ),
  );
  for (const id of moved) if (id) zero.delete(id);
  return zero;
}

import { addDays } from "./money";

type BalancePart = {
  account_id: string;
  value_cents: number | null;
  date: string | null;
  status: "reported" | "estimated" | "carried" | "settled" | "unknown";
  source: string | null;
};
export type ValuePoint = {
  date: string;
  value_cents: number;
  estimated?: boolean;
  complete?: boolean;
  balances?: BalancePart[];
};
export type HistoryAccount = {
  id: string;
  balance_cents: number | null;
  balance_complete?: boolean | null;
  estimated?: boolean;
  balance_date?: string | null;
  balance_source?: string | null;
  /** The date of the account's latest reading when that reading was $0 and nothing has posted since: from then on its
   * balance is known (settled), not estimated. */
  settled_from?: string | null;
};
export type BalanceSnapshot = {
  account_id: string;
  date: string;
  value_cents: number;
  estimated?: boolean;
  source?: string;
};

// A reading this recent is the account's current balance: banks report a day behind and don't sync on weekends, so only an
// older one is a carried estimate.
const CURRENT_DAYS = 3;

// How a reading taken on `observed` stands on `date`. A $0 reading with nothing posted since stays exact however old it is.
function standing(
  observed: string,
  date: string,
  value: number,
  estimated: boolean | undefined,
  account: HistoryAccount,
): BalancePart["status"] {
  if (value === 0 && account.settled_from && observed >= account.settled_from) return "settled";
  if (observed < addDays(date, -CURRENT_DAYS)) return "carried";
  return estimated ? "estimated" : "reported";
}

// Change between two points over the accounts with a value at both, so an account with no history adds no jump.
// firstPosted: an account whose first transaction came after the start had nothing then, so it counts from $0.
export function valueChange(from: ValuePoint, to: ValuePoint, firstPosted?: Map<string, string>) {
  if (!from.balances || !to.balances) return to.value_cents - from.value_cents;
  const start = new Map(from.balances.map((b) => [b.account_id, b.value_cents]));
  return to.balances.reduce((s, b) => {
    const a =
      start.get(b.account_id) ?? ((firstPosted?.get(b.account_id) ?? "") > from.date ? 0 : null);
    return a == null || b.value_cents == null ? s : s + b.value_cents - a;
  }, 0);
}

// Visibility is a display preference, never an accounting filter. Unknown opening/closing dates are not zero balances.
// One balance per account: snapshots already include transfers, holdings and signed card debt. Never add those again.
export function portfolioHistory(
  rows: BalanceSnapshot[],
  accounts: HistoryAccount[],
  asOf: string,
  chartStart = "",
  dates?: string[],
): ValuePoint[] {
  const wanted = new Map(accounts.map((a) => [a.id, a]));
  if (!wanted.size) return [];
  const ordered = rows
    .filter((r) => wanted.has(r.account_id) && r.date <= asOf)
    .toSorted((a, b) => a.date.localeCompare(b.date));
  const days = [...new Set(dates ?? [...ordered.map((r) => r.date), chartStart, asOf])]
    .filter((d) => !!d && d >= chartStart && d <= asOf)
    .sort();
  const last = new Map<string, BalanceSnapshot>();
  const out: ValuePoint[] = [];
  let index = 0;
  for (const date of days) {
    while (index < ordered.length && ordered[index].date <= date) {
      const r = ordered[index++];
      if (last.get(r.account_id)?.date === r.date)
        throw new Error("Duplicate account balance snapshot");
      last.set(r.account_id, r);
    }
    const balances: BalancePart[] = [...wanted.values()].map((a) => {
      // A current complete value replaces this account's snapshot, never adds to it. It is never projected backward.
      if (date === asOf && a.balance_complete !== false && a.balance_cents != null) {
        const observed = a.balance_date ?? asOf;
        return {
          account_id: a.id,
          value_cents: a.balance_cents,
          date: observed,
          status: standing(observed, date, a.balance_cents, a.estimated, a),
          source: a.balance_source ?? null,
        };
      }
      const r = last.get(a.id);
      return r
        ? {
            account_id: a.id,
            value_cents: r.value_cents,
            date: r.date,
            status: standing(r.date, date, r.value_cents, r.estimated, a),
            source: r.source ?? null,
          }
        : { account_id: a.id, value_cents: null, date: null, status: "unknown", source: null };
    });
    out.push({
      date,
      value_cents: balances.reduce((s, b) => s + (b.value_cents ?? 0), 0),
      estimated: balances.some((b) => b.status === "estimated" || b.status === "carried"),
      complete: balances.every((b) => b.status !== "unknown"),
      balances,
    });
  }
  return out;
}

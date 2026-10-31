import type { BalanceSnapshot } from "./investments";
import { addDays } from "./money";
import { rangeStart, type ValueRange } from "./value-ranges";

export type Posted = {
  account_id: string;
  date: string;
  amount_cents: number;
  category: string | null;
};
export const WORTH_RANGES = ["1M", "3M", "1Y", "ALL"] as const satisfies readonly ValueRange[];
type WorthRange = (typeof WORTH_RANGES)[number];

export const monthEnd = (date: string) =>
  new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7), 0)).toISOString().slice(0, 10);
export const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
export const daysFrom = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};
// Saturdays, then the last day itself.
const weeksFrom = (from: string, to: string) =>
  daysFrom(from, to).filter((d) => d === to || new Date(`${d}T00:00:00Z`).getUTCDay() === 6);
const monthEnds = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = monthEnd(from); d < monthStart(to); d = monthEnd(addDays(d, 1))) out.push(d);
  return out;
};

export function rangeDates(range: WorthRange, first: string, asOf: string): string[] {
  if (range === "ALL") return [...monthEnds(first, asOf), ...weeksFrom(monthStart(asOf), asOf)];
  const from = [rangeStart(range, asOf), first].sort()[1];
  if (range === "1Y") return [...monthEnds(from, asOf), asOf];
  return range === "3M" ? weeksFrom(from, asOf) : daysFrom(from, asOf);
}

// The rule that built the saved month-end investment values: money put in, plus dividends.
const NOT_PUT_IN = new Set([
  "Investments:Buy",
  "Investments:Sell",
  "Investments:Add Shares",
  "Investments:Remove Shares",
  "Adjustment",
]);
const counts = (t: Posted, investment: boolean) => !investment || !NOT_PUT_IN.has(t.category ?? "");

// Until its daily readings start, an account has one saved balance per month-end.
export function dailyFrom(snapshots: BalanceSnapshot[]) {
  const start = new Map<string, string>(),
    monthly = new Set<string>();
  for (const s of snapshots.toSorted((a, b) => a.date.localeCompare(b.date))) {
    if (start.has(s.account_id)) continue;
    if (s.date === monthEnd(s.date)) monthly.add(s.account_id);
    else start.set(s.account_id, s.date);
  }
  return new Map([...monthly].map((id) => [id, start.get(id) ?? "9999-12-31"]));
}

// Balances on days without a saved one. Nothing here is saved.
// Before an account's first saved balance: everything posted so far. Between month-ends: the month-end before, plus what posted since.
// `posted` must hold every row from before each first saved balance, and from the start of the first in-between date's month.
export function calculatedBalances(
  snapshots: BalanceSnapshot[],
  accounts: { id: string; kind: string | null }[],
  posted: Posted[],
  dates: string[],
): BalanceSnapshot[] {
  const starts = dailyFrom(snapshots),
    saved = Map.groupBy(snapshots, (s) => s.account_id),
    rows = Map.groupBy(posted, (t) => t.account_id);
  return accounts.flatMap(({ id, kind }) => {
    const readings = (saved.get(id) ?? []).toSorted((a, b) => a.date.localeCompare(b.date)),
      first = readings[0]?.date;
    if (!first) return [];
    const start = starts.get(id) ?? first;
    const mine = (rows.get(id) ?? []).filter((t) => counts(t, kind === "investment"));
    const upTo = (date: string) =>
      mine.reduce((sum, t) => (t.date <= date ? sum + t.amount_cents : sum), 0);
    return dates.flatMap((date) => {
      if (date < first)
        return mine.some((t) => t.date <= date)
          ? [{ account_id: id, date, value_cents: upTo(date), estimated: true }]
          : [];
      if (date >= start || date === monthEnd(date) || readings.some((r) => r.date === date))
        return [];
      const anchor = readings.find((r) => r.date === addDays(monthStart(date), -1));
      return anchor
        ? [
            {
              account_id: id,
              date,
              value_cents: anchor.value_cents + upTo(date) - upTo(anchor.date),
              estimated: true,
            },
          ]
        : [];
    });
  });
}

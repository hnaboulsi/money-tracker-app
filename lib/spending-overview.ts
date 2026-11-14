import { addDays } from "./money";
import { monthRange, spending } from "./spending";
import type { SpendingDay } from "./spending-presentation";
import { all, must, type Db } from "./supabase";

export function adjacentPeriod(period: string, offset: number) {
  monthRange(period);
  if (period.length === 4) return String(Number(period) + offset);
  return new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1 + offset, 1))
    .toISOString()
    .slice(0, 7);
}
// Six months ending at `anchor` (the current month) while the period is inside them, so picking a bar never slides the chart.
export function historyMonths(period: string, anchor = period) {
  monthRange(period);
  if (period.length === 4)
    return Array.from({ length: 12 }, (_, i) => `${period}-${String(i + 1).padStart(2, "0")}`);
  const end = period <= anchor && period >= adjacentPeriod(anchor, -5) ? anchor : period;
  return Array.from({ length: 6 }, (_, i) => adjacentPeriod(end, i - 5));
}
export async function spendingOverview(
  db: Db,
  period: string,
  account?: string,
  gross = false,
  anchor = period,
) {
  const previous_period = adjacentPeriod(period, -1),
    months = historyMonths(period, anchor);
  const medianMonths =
    period.length === 4
      ? months.filter((m) => m < anchor)
      : Array.from({ length: 5 }, (_, i) => adjacentPeriod(period, i - 5)).filter(
          (m) => m < anchor,
        );
  const readStart = [months[0], ...medianMonths].sort()[0];
  const [current, previous, recent] = await Promise.all([
    spending(db, period, account, gross),
    spending(db, previous_period, account, gross),
    all((from, to) => {
      let q = db
        .from("spending_entries")
        .select("date,spent_cents")
        .gte("date", `${readStart}-01`)
        .lt("date", monthRange(months.at(-1)!).end)
        .order("entry_id");
      if (account) q = q.eq("account_id", account);
      if (gross) q = q.gt("spent_cents", 0);
      return q.range(from, to);
    }),
  ]);
  const totals = new Map<string, number>();
  for (const row of recent) {
    const key = row.date.slice(0, 7);
    totals.set(key, (totals.get(key) ?? 0) + row.spent_cents);
  }
  const median_cents = medianCents(medianMonths.map((m) => totals.get(m) ?? 0));
  return {
    current,
    previous,
    previous_period,
    median_cents,
    median_months: medianMonths,
    change_cents: current.total_cents - previous.total_cents,
    history: months.map((month) => ({ month, total_cents: totals.get(month) ?? 0 })),
  };
}

// Purchases whose posted refunds cover them in full. With refunds counted in the month they arrive, only refunds before `before` count.
export async function fullyRefunded(db: Db, purchaseIds: string[], before: string | null) {
  const out = new Set<string>();
  for (let i = 0; i < purchaseIds.length; i += 100) {
    const ids = purchaseIds.slice(i, i + 100);
    const [purchases, refunds] = await Promise.all([
      db.from("transactions").select("id,amount_cents").in("id", ids).then(must),
      all((f, t) => {
        let q = db
          .from("transactions")
          .select("id,refund_of,amount_cents")
          .in("refund_of", ids)
          .eq("pending", false)
          .eq("stale", false)
          .gt("amount_cents", 0);
        if (before) q = q.lt("date", before);
        return q.order("id").range(f, t);
      }),
    ]);
    for (const p of purchases)
      if (
        p.amount_cents < 0 &&
        refunds.filter((r) => r.refund_of === p.id).reduce((s, r) => s + r.amount_cents, 0) >=
          -p.amount_cents
      )
        out.add(p.id);
  }
  return out;
}

// Accounting-entry dates follow the app's refund-timing policy. These are recorded ledger totals, not invented bank balances.
export function cumulativeSpending(
  entries: { date: string; spent_cents: number }[],
  period: string,
  now: string,
): SpendingDay[] {
  const { start, end } = monthRange(period);
  const through = now >= start && now < end ? now : addDays(end, -1);
  const amounts = new Map<string, number>();
  for (const e of entries) amounts.set(e.date, (amounts.get(e.date) ?? 0) + e.spent_cents);
  const out: SpendingDay[] = [];
  let value_cents = 0;
  for (let ms = Date.parse(start); ms <= Date.parse(through); ms += 86400000) {
    const date = new Date(ms).toISOString().slice(0, 10);
    value_cents += amounts.get(date) ?? 0;
    out.push({ date, value_cents });
  }
  return out;
}

export function spendingPace(
  current: { date: string; spent_cents: number }[],
  previous: { date: string; spent_cents: number }[],
  period: string,
  previousPeriod: string,
  now: string,
) {
  const inProgress = period === now.slice(0, period.length);
  const currentSeries = cumulativeSpending(current, period, now),
    priorSeries = cumulativeSpending(previous, previousPeriod, "9999-12-31");
  const amount = currentSeries.at(-1)?.value_cents ?? 0,
    total = priorSeries.at(-1)?.value_cents ?? 0;
  const sameDay = Math.min((currentSeries.length || 1) - 1, priorSeries.length - 1),
    comparison = inProgress ? (priorSeries[sameDay]?.value_cents ?? 0) : total;
  return {
    inProgress,
    amount,
    total,
    comparison,
    delta: amount - comparison,
    day: sameDay + 1,
    currentSeries,
    priorSeries,
  };
}

export function medianCents(values: number[]) {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

type Entry = { date: string; category: string; spent_cents: number };
export function categoryChanges(
  current: Entry[],
  previous: Entry[],
  pace: ReturnType<typeof spendingPace>,
) {
  const deltas = new Map<string, number>();
  function add(rows: Entry[], through: string, sign: number) {
    for (const row of rows) {
      if (row.date > through) continue;
      const key = row.category.split(":")[0];
      deltas.set(key, (deltas.get(key) ?? 0) + sign * row.spent_cents);
    }
  }
  add(current, pace.currentSeries.at(-1)!.date, 1);
  add(
    previous,
    pace.priorSeries[pace.inProgress ? pace.day - 1 : pace.priorSeries.length - 1].date,
    -1,
  );
  return [...deltas].filter(([, v]) => v).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
}

export type MonthSummary = {
  month: string;
  through: number | null;
  total: number;
  prior: number;
  categories: { name: string; cents: number; delta: number }[];
  rest: { cents: number; delta: number } | null;
};
// Each month of `year` up to now against the same month a year earlier; the month in progress stops at today in both.
export function monthSummaries(
  current: Entry[],
  previous: Entry[],
  year: string,
  now: string,
): MonthSummary[] {
  return historyMonths(year)
    .filter((month) => month <= now.slice(0, 7))
    .map((month) => {
      const before = `${Number(year) - 1}${month.slice(4)}`;
      const own = current.filter((e) => e.date.startsWith(month)),
        old = previous.filter((e) => e.date.startsWith(before));
      const pace = spendingPace(own, old, month, before, now),
        deltas = new Map(categoryChanges(own, old, pace));
      const spent = new Map<string, number>(),
        through = pace.currentSeries.at(-1)!.date;
      for (const e of own)
        if (e.date <= through) {
          const name = e.category.split(":")[0];
          spent.set(name, (spent.get(name) ?? 0) + e.spent_cents);
        }
      const size = (c: { cents: number; delta: number }) =>
        Math.max(Math.abs(c.cents), Math.abs(c.cents - c.delta));
      const ranked = [...new Set([...spent.keys(), ...deltas.keys()])]
        .map((name) => ({ name, cents: spent.get(name) ?? 0, delta: deltas.get(name) ?? 0 }))
        .filter(size)
        .sort((a, b) => size(b) - size(a));
      const categories = ranked.slice(0, 5).sort((a, b) => b.cents - a.cents),
        others = ranked.slice(5);
      const rest = others.length
        ? {
            cents: others.reduce((sum, c) => sum + c.cents, 0),
            delta: others.reduce((sum, c) => sum + c.delta, 0),
          }
        : null;
      return {
        month,
        through: pace.inProgress ? pace.day : null,
        total: pace.amount,
        prior: pace.comparison,
        categories,
        rest,
      };
    });
}

import type { BalanceSnapshot, HistoryAccount } from "./investments";

type ValuedHolding = {
  account_id: string | null;
  cost_basis_cents: number | null;
  market_value_cents: number | null;
};
export function holdingTotals(holdings: ValuedHolding[]) {
  const known = holdings.filter((h) => h.cost_basis_cents != null && h.market_value_cents != null);
  const value = known.reduce((s, h) => s + h.market_value_cents!, 0),
    basis = known.reduce((s, h) => s + h.cost_basis_cents!, 0);
  const accounts = [...new Set(holdings.map((h) => h.account_id))];
  const completeAccounts = accounts.filter((id) =>
    holdings
      .filter((h) => h.account_id === id)
      .every((h) => h.cost_basis_cents != null && h.market_value_cents != null),
  ).length;
  return {
    known_value_cents: value,
    basis: known.length ? basis : null,
    gain: known.length ? value - basis : null,
    pct: basis ? ((value - basis) / basis) * 100 : null,
    known: known.length,
    total: holdings.length,
    completeAccounts,
    accounts: accounts.length,
  };
}
type Position = ValuedHolding & {
  id: string;
  symbol: string | null;
  description: string | null;
  shares: number | null;
};
export function combineHoldings(holdings: Position[]) {
  const sum = (values: (number | null)[]) =>
    values.some((v) => v == null) ? null : values.reduce<number>((s, v) => s + Number(v), 0);
  return Object.values(
    Object.groupBy(holdings, (h) => (h.symbol || h.description || h.id).trim().toUpperCase()),
  )
    .map((group) => {
      const same = group!,
        first = same[0];
      return {
        id: first.id,
        symbol: first.symbol,
        description: first.description,
        shares: sum(same.map((h) => h.shares)),
        cost_basis_cents: sum(same.map((h) => h.cost_basis_cents)),
        market_value_cents: sum(same.map((h) => h.market_value_cents)),
      };
    })
    .toSorted((a, b) => (b.market_value_cents ?? 0) - (a.market_value_cents ?? 0));
}
// Trading within an account changes positions, not external funding. An ambiguous transfer is not guessed.
export function externalInvestmentFlow(t: {
  amount_cents: number;
  description?: string | null;
  memo?: string;
  spending_type?: string;
  category?: string | null;
}) {
  if (t.spending_type !== "transfer" || /^\s*investments:/i.test(t.category ?? "")) return null;
  const text = `${t.description ?? ""} ${t.memo ?? ""}`;
  if (/\b(buy|bought|sell|sold|purchase|sale|reinvest\w*|dividend)\b/i.test(text)) return null;
  return /\b(ach|deposit|withdrawal|wire|cash transfer|bank transfer|transfer (?:funds )?(?:to|from)|tfr|of \$[\d,.]+ from \w+ brokerage account|ira (?:regular )?contrib)\b/i.test(
    text,
  )
    ? t.amount_cents
    : undefined;
}
// Investment history before daily readings is money put in, not market value, so charts start at the first reading that
// every older account has. An account opened after that counts from $0, then from its deposits until its first reading.
export function marketHistory<T extends HistoryAccount>(
  rows: BalanceSnapshot[],
  accounts: T[],
  deposits: { account_id: string; date: string; amount_cents: number }[],
) {
  const histories = accounts.map((a) => {
    const own = rows
        .filter((r) => r.account_id === a.id)
        .toSorted((x, y) => x.date.localeCompare(y.date)),
      cost = own.findLast((r) => r.estimated)?.date;
    return {
      account: a,
      cost,
      first: own.find((r) => !r.estimated && r.date > (cost ?? ""))?.date,
    };
  });
  const from =
    histories
      .flatMap((h) => (h.cost && h.first ? [h.first] : []))
      .sort()
      .at(-1) ?? null;
  if (!from) return { from, rows, accounts };
  const opened = histories.flatMap(({ account, cost, first }) => {
    const early = deposits
      .filter((d) => d.account_id === account.id && d.date < (first ?? ""))
      .toSorted((x, y) => x.date.localeCompare(y.date));
    return !cost && first && first > from && early.length && early[0].date > from
      ? [{ account, early }]
      : [];
  });
  const added = opened.flatMap(({ account, early }) => [
    { account_id: account.id, date: from, value_cents: 0 },
    ...[...new Set(early.map((d) => d.date))].map((date) => ({
      account_id: account.id,
      date,
      value_cents: early.filter((d) => d.date <= date).reduce((s, d) => s + d.amount_cents, 0),
    })),
  ]);
  const ids = new Set(opened.map((o) => o.account.id));
  return {
    from,
    rows: [...rows, ...added],
    accounts: accounts.map((a) => (ids.has(a.id) ? { ...a, settled_from: from } : a)),
  };
}

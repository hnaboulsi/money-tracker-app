import { describe, expect, test } from "vitest";
import {
  combineHoldings,
  externalInvestmentFlow,
  holdingTotals,
  marketHistory,
} from "./investment-summary";
import { portfolioHistory, valueChange } from "./investments";

test("cost, value and gain use exactly the same known-basis holdings", () => {
  const total = holdingTotals([
    { account_id: "a", cost_basis_cents: 2000, market_value_cents: 2600 },
    { account_id: "b", cost_basis_cents: null, market_value_cents: 3500 },
  ]);
  expect(total.known_value_cents - total.basis!).toBe(total.gain);
  expect(total).toMatchObject({
    known_value_cents: 2600,
    gain: 600,
    completeAccounts: 1,
    accounts: 2,
  });
});

test("reinvestment is not a withdrawal; unrecognizable transfers stay unknown", () => {
  expect(
    externalInvestmentFlow({
      amount_cents: -75,
      spending_type: "transfer",
      description: "Dividend reinvestment purchase",
    }),
  ).toBeNull();
  expect(
    externalInvestmentFlow({
      amount_cents: -4000,
      spending_type: "transfer",
      description: "ACH withdrawal",
    }),
  ).toBe(-4000);
  expect(
    externalInvestmentFlow({
      amount_cents: -4000,
      spending_type: "transfer",
      description: "Adjustment",
    }),
  ).toBeUndefined();
});

test("investment categories are trades, and only known wording counts as money in or out", () => {
  const flow = (description: string, amount_cents: number, category = "Transfer") =>
    externalInvestmentFlow({
      amount_cents,
      spending_type: "transfer",
      description,
      memo: description,
      category,
    });
  expect(flow("TOTAL MARKET INDEX", -700, "Investments:Buy")).toBeNull();
  expect(flow("Bitcoin (BTC)", 50000, "Investments:Sell")).toBeNull();
  expect(flow("TRANSFER FUNDS FROM FIRST BANK - ...000", 4000)).toBe(4000);
  expect(flow("TRANSFER FUNDS TO FIRST BANK - ...000", -12000)).toBe(-12000);
  expect(flow("Tfr FIRST BANK NA", -200000)).toBe(-200000);
  expect(flow("of $1,000.00 from Harbor Brokerage account ending in 0000", -100000)).toBe(-100000);
  expect(flow("IRA REGULAR CONTRIB", 60000)).toBe(60000);
  for (const unknown of ["Harbor", "Live Opening Balance", "TOTAL MARKET INDEX"])
    expect(flow(unknown, -15000)).toBeUndefined();
});

describe("combineHoldings", () => {
  const holding = (
    id: string,
    account_id: string,
    symbol: string,
    shares: number,
    cost_basis_cents: number | null,
    market_value_cents: number,
  ) => ({
    id,
    account_id,
    symbol,
    description: symbol,
    shares,
    cost_basis_cents,
    market_value_cents,
  });

  test("adds the same asset across accounts and sorts by value", () => {
    const rows = combineHoldings([
      holding("1", "a", "ABC", 4, 20000, 30000),
      holding("2", "a", "XYZ", 2, 15000, 60000),
      holding("3", "b", "abc", 6, 30000, 42000),
    ]);
    expect(rows.map((r) => [r.symbol, r.shares, r.cost_basis_cents, r.market_value_cents])).toEqual(
      [
        ["ABC", 10, 50000, 72000],
        ["XYZ", 2, 15000, 60000],
      ],
    );
  });

  test("leaves the cost unknown when one account does not report it", () => {
    expect(
      combineHoldings([
        holding("1", "a", "MMF", 3, 300, 300),
        holding("2", "b", "MMF", 6, null, 600),
      ])[0],
    ).toMatchObject({ cost_basis_cents: null, market_value_cents: 900 });
  });
});

describe("marketHistory", () => {
  const row = (account_id: string, date: string, value_cents: number, estimated = false) => ({
    account_id,
    date,
    value_cents,
    estimated,
  });

  const account = (id: string, balance_cents: number) => ({
    id,
    balance_cents,
    balance_complete: true,
    balance_date: "2026-08-20",
  });

  const stock = [
    row("stock", "2026-05-31", 500000, true),
    row("stock", "2026-06-15", 80000),
    row("stock", "2026-06-16", 82000),
    row("stock", "2026-08-19", 75000),
  ];

  const crypto = [
    row("crypto", "2026-05-31", 0, true),
    row("crypto", "2026-06-16", 300000),
    row("crypto", "2026-08-19", 210000),
  ];

  test("starts at the first reading every older account has, never at money put in", () => {
    const m = marketHistory(
      [...stock, ...crypto],
      [account("stock", 76000), account("crypto", 220000)],
      [],
    );
    expect(m.from).toBe("2026-06-16");
    const points = portfolioHistory(m.rows, m.accounts, "2026-08-20", m.from!);
    expect(points[0]).toMatchObject({
      date: "2026-06-16",
      value_cents: 382000,
      estimated: false,
      complete: true,
    });
    expect(valueChange(points[0], points.at(-1)!)).toBe(-86000);
  });

  test("an account opened later counts from $0 and then its deposits", () => {
    const ira = [row("ira", "2026-08-12", 50000), row("ira", "2026-08-19", 51000)];
    const m = marketHistory(
      [...stock, ...ira],
      [account("stock", 76000), account("ira", 51000)],
      [{ account_id: "ira", date: "2026-08-08", amount_cents: 50000 }],
    );
    expect(m.from).toBe("2026-06-15");
    const points = portfolioHistory(m.rows, m.accounts, "2026-08-20", m.from!);
    const iras = Object.fromEntries(
      points.map((p) => [p.date, p.balances!.find((b) => b.account_id === "ira")!]),
    );
    expect(iras["2026-06-15"]).toMatchObject({ value_cents: 0, status: "settled" });
    expect(iras["2026-08-08"]).toMatchObject({ value_cents: 50000 });
    expect(points.every((p) => p.complete)).toBe(true);
    expect(valueChange(points[0], points.at(-1)!) - 50000).toBe(-3000);
  });

  test("a later account with no recorded deposit stays unknown, and history without estimates is left alone", () => {
    const ira = [row("ira", "2026-08-12", 50000)];
    const m = marketHistory(
      [...stock, ...ira],
      [account("stock", 76000), account("ira", 50000)],
      [],
    );
    expect(portfolioHistory(m.rows, m.accounts, "2026-08-20", m.from!)[0].complete).toBe(false);
    expect(marketHistory(ira, [account("ira", 50000)], [])).toMatchObject({
      from: null,
      rows: ira,
    });
  });
});

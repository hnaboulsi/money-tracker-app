import { describe, expect, test } from "vitest";
import { portfolioHistory, type BalanceSnapshot } from "./investments";
import { safeNext } from "./auth";
const snap = (
  account_id: string,
  date: string,
  value_cents: number,
  estimated = false,
): BalanceSnapshot => ({ account_id, date, value_cents, estimated, source: "simplefin" });

describe("account value history", () => {
  test("a reading from the last few days is the current balance; an older one is a carried estimate", () => {
    const at = (balance_date: string) =>
      portfolioHistory([], [{ id: "a", balance_cents: 100, balance_date }], "2024-06-10")[0];
    expect(at("2024-06-09")).toMatchObject({ estimated: false });
    expect(at("2024-06-07").balances?.[0]).toMatchObject({
      status: "reported",
      date: "2024-06-07",
    });
    expect(at("2024-06-06")).toMatchObject({ estimated: true });
    expect(at("2024-06-06").balances?.[0]).toMatchObject({ status: "carried" });
    // a reconstructed snapshot stays an estimate even when recent
    expect(
      portfolioHistory(
        [snap("a", "2024-06-09", 100, true)],
        [{ id: "a", balance_cents: null, balance_complete: false }],
        "2024-06-10",
      ).at(-1),
    ).toMatchObject({ estimated: true });
  });
  test("a $0 reading with nothing posted since is settled, not an estimate, however old; the total is unchanged", () => {
    const rows = [snap("bank", "2024-06-09", 500), snap("old", "2022-01-31", 0, true)];
    const accounts = [
      { id: "bank", balance_cents: 500, balance_date: "2024-06-09" },
      { id: "old", balance_cents: 0, balance_complete: false, settled_from: "2022-01-31" },
    ];
    const today = portfolioHistory(rows, accounts, "2024-06-10").at(-1)!;
    expect(today).toMatchObject({ value_cents: 500, estimated: false, complete: true });
    expect(today.balances?.find((b) => b.account_id === "old")).toMatchObject({
      value_cents: 0,
      status: "settled",
      date: "2022-01-31",
    });
    // without that evidence it's still carried
    expect(
      portfolioHistory(
        rows,
        accounts.map((a) => ({ ...a, settled_from: null })),
        "2024-06-10",
      ).at(-1),
    ).toMatchObject({ value_cents: 500, estimated: true });
    // only $0 can be settled, and only from the reading the evidence is about
    expect(
      portfolioHistory(
        [snap("old", "2022-01-31", 700)],
        [{ id: "old", balance_cents: null, balance_complete: false, settled_from: "2022-01-31" }],
        "2024-06-10",
      ).at(-1),
    ).toMatchObject({ estimated: true });
    expect(
      portfolioHistory(
        [snap("old", "2022-01-31", 0)],
        [{ id: "old", balance_cents: null, balance_complete: false, settled_from: "2023-01-31" }],
        "2024-06-10",
      ).at(-1),
    ).toMatchObject({ estimated: true });
  });
  test("retains hidden and closed accounts even without a complete current balance", () => {
    const rows = [
      snap("bank", "2024-05-31", 10000),
      snap("old", "2024-05-31", 20000, true),
      snap("old", "2024-06-30", 0),
    ];
    const accounts = [
      { id: "bank", balance_cents: 30000 },
      { id: "old", balance_cents: 0, balance_complete: false, hidden: true },
    ];
    const points = portfolioHistory(rows, accounts, "2024-07-10");
    expect(points.map((p) => p.value_cents)).toEqual([30000, 10000, 30000]);
    expect(points[0]).toMatchObject({ estimated: true, complete: true });
    expect(
      portfolioHistory(
        rows,
        accounts.map((a) => ({ ...a, hidden: false })),
        "2024-07-10",
      ),
    ).toEqual(points);
    expect(points.at(-1)?.balances?.find((b) => b.account_id === "old")).toMatchObject({
      value_cents: 0,
      status: "carried",
      date: "2024-06-30",
    });
  });
  test("does not infer closure or erase a hidden account's last nonzero debt", () => {
    const points = portfolioHistory(
      [snap("closed", "2024-05-31", -700)],
      [{ id: "closed", balance_cents: 0, balance_complete: false }],
      "2024-07-01",
    );
    expect(points.at(-1)).toMatchObject({ value_cents: -700, estimated: true });
  });
  test("never projects current values backward or pretends an unknown opening balance is zero", () => {
    const points = portfolioHistory(
      [snap("a", "2024-05-31", 100), snap("new", "2024-06-30", 200)],
      [
        { id: "a", balance_cents: 150 },
        { id: "new", balance_cents: 250 },
      ],
      "2024-07-01",
    );
    expect(points[0]).toMatchObject({ value_cents: 100, complete: false });
    expect(points[0].balances?.[1]).toMatchObject({ value_cents: null, status: "unknown" });
    expect(points.at(-1)).toMatchObject({ value_cents: 400, complete: true });
  });
  test("current activity-only values cannot override known historical balances", () => {
    expect(
      portfolioHistory(
        [snap("a", "2024-05-31", 800)],
        [{ id: "a", balance_cents: -10000, balance_complete: false }],
        "2024-06-10",
      ).at(-1),
    ).toMatchObject({ value_cents: 800, estimated: true });
  });
  test("marks forward-filled reported balances as estimates and preserves exact-date provenance", () => {
    const points = portfolioHistory(
      [snap("a", "2024-05-20", 100), snap("b", "2024-05-31", 200)],
      [
        { id: "a", balance_cents: null, balance_complete: false },
        { id: "b", balance_cents: null, balance_complete: false },
      ],
      "2024-06-01",
    );
    expect(points[1]).toMatchObject({ value_cents: 300, estimated: true });
    expect(points[1].balances).toEqual([
      {
        account_id: "a",
        value_cents: 100,
        date: "2024-05-20",
        status: "carried",
        source: "simplefin",
      },
      {
        account_id: "b",
        value_cents: 200,
        date: "2024-05-31",
        status: "reported",
        source: "simplefin",
      },
    ]);
  });
  test("signed assets and liabilities include credit balances without flipping signs by account kind", () => {
    const accounts = [
      { id: "cash", balance_cents: 1000 },
      { id: "debt", balance_cents: -300 },
      { id: "credit", balance_cents: 50 },
    ];
    expect(portfolioHistory([], accounts, "2024-06-01")[0].value_cents).toBe(750);
  });
  test("transfers cancel through the account balances; holdings and current balance are not added to a snapshot", () => {
    const points = portfolioHistory(
      [
        snap("bank", "2024-05-30", 1000),
        snap("investment", "2024-05-30", 500),
        snap("bank", "2024-05-31", 600),
        snap("investment", "2024-05-31", 900),
      ],
      [
        { id: "bank", balance_cents: 600 },
        { id: "investment", balance_cents: 900 },
      ],
      "2024-06-01",
    );
    expect(points.map((p) => p.value_cents)).toEqual([1500, 1500, 1500]);
  });
  test("seeds a displayed range from older snapshots, ignores future snapshots and does not mutate input", () => {
    const rows = [snap("a", "2024-08-01", 9999), snap("a", "2024-05-20", 100)];
    const copy = structuredClone(rows);
    const points = portfolioHistory(
      rows,
      [{ id: "a", balance_cents: null, balance_complete: false }],
      "2024-07-01",
      "2024-06-01",
    );
    expect(points.map((p) => p.value_cents)).toEqual([100, 100]);
    expect(points[0]).toMatchObject({ estimated: true });
    expect(rows).toEqual(copy);
  });
  test("rejects duplicate account/day snapshots instead of double counting or silently picking one", () => {
    expect(() =>
      portfolioHistory(
        [snap("a", "2024-05-31", 100), snap("a", "2024-05-31", 200)],
        [{ id: "a", balance_cents: 300 }],
        "2024-06-01",
      ),
    ).toThrow("Duplicate");
  });
  test("keeps all dates partial for an account with no evidence and labels stale current values", () => {
    expect(
      portfolioHistory(
        [],
        [{ id: "unknown", balance_cents: 0, balance_complete: false }],
        "2024-06-01",
      )[0],
    ).toMatchObject({ complete: false, value_cents: 0 });
    expect(
      portfolioHistory(
        [],
        [{ id: "a", balance_cents: 100, balance_date: "2024-05-20" }],
        "2024-06-01",
      )[0],
    ).toMatchObject({ estimated: true });
    expect(portfolioHistory([], [], "2024-06-01")).toEqual([]);
  });
});
test("OAuth redirect stays local and preserves account filters", () => {
  for (const value of [
    "https://evil.test",
    "//evil.test",
    "/\\evil.test",
    "/\t/evil.test",
    undefined,
  ])
    expect(safeNext(value)).toBe("/");
  expect(safeNext("/investments?account=123")).toBe("/investments?account=123");
});

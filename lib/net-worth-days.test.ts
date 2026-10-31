import { expect, test } from "vitest";
import { calculatedBalances, dailyFrom, daysFrom, rangeDates } from "./net-worth-days";
import { valueChange } from "./investments";

const snap = (account_id: string, date: string, value_cents: number, estimated = true) => ({
  account_id,
  date,
  value_cents,
  estimated,
});
const row = (
  account_id: string,
  date: string,
  amount_cents: number,
  category: string | null = "Transfer",
) => ({ account_id, date, amount_cents, category });
const on = (
  rows: { account_id: string; date: string; value_cents: number }[],
  id: string,
  date: string,
) => rows.find((r) => r.account_id === id && r.date === date)?.value_cents;

test("each range has one spacing, and All switches to weeks for the current month", () => {
  expect(rangeDates("ALL", "2026-09-30", "2026-12-26")).toEqual([
    "2026-09-30",
    "2026-10-31",
    "2026-11-30",
    "2026-12-05",
    "2026-12-12",
    "2026-12-19",
    "2026-12-26",
  ]);
  expect(rangeDates("1Y", "2023-02-28", "2026-12-26")).toHaveLength(13);
  expect(rangeDates("1Y", "2023-02-28", "2026-12-26").slice(0, 2)).toEqual([
    "2025-12-31",
    "2026-01-31",
  ]);
  expect(rangeDates("3M", "2023-02-28", "2026-12-24").slice(-3)).toEqual([
    "2026-12-12",
    "2026-12-19",
    "2026-12-24",
  ]);
  expect(rangeDates("1M", "2023-02-28", "2026-12-26")).toEqual(
    daysFrom("2026-11-26", "2026-12-26"),
  );
  expect(rangeDates("1Y", "2026-11-30", "2026-12-26")[0]).toBe("2026-11-30");
});

test("a 2024 month opens into days: a mid-month transfer to a brokerage moves on the day it happened and isn't a loss", () => {
  const snapshots = [
    snap("bank", "2024-04-30", 100000),
    snap("bank", "2024-05-31", 40000),
    snap("broker", "2024-04-30", 5000),
    snap("broker", "2024-05-31", 65005),
  ];
  const posted = [
    row("bank", "2024-05-14", -60000),
    row("broker", "2024-05-14", 60000),
    row("broker", "2024-05-15", -59000, "Investments:Buy"),
    row("broker", "2024-05-15", 5, "Investments:Dividend Income"),
    row("broker", "2024-05-16", 900, "Adjustment"),
    row("broker", "2024-05-16", 300, "Investments:Sell"),
  ];
  const days = daysFrom("2024-05-01", "2024-05-31");
  const out = calculatedBalances(
    snapshots,
    [
      { id: "bank", kind: "checking" },
      { id: "broker", kind: "investment" },
    ],
    posted,
    days,
  );
  expect(
    ["2024-05-13", "2024-05-14", "2024-05-30"].map((d) => [
      on(out, "bank", d),
      on(out, "broker", d),
    ]),
  ).toEqual([
    [100000, 5000],
    [40000, 65000],
    [40000, 65005],
  ]);
  expect(out.every((r) => r.estimated)).toBe(true);
  expect(out.some((r) => r.date === "2024-05-31")).toBe(false); // the saved month-end stands
});

test("before its first saved balance an account is everything posted so far, and unknown before anything posted", () => {
  const out = calculatedBalances(
    [snap("new", "2024-05-31", 700), snap("old", "2024-05-31", 1500)],
    [
      { id: "new", kind: "savings" },
      { id: "old", kind: "credit" },
    ],
    [row("new", "2024-05-28", 700), row("old", "2022-09-10", 1000), row("old", "2024-05-20", 500)],
    daysFrom("2024-05-01", "2024-05-30"),
  );
  expect([on(out, "new", "2024-05-27"), on(out, "new", "2024-05-28")]).toEqual([undefined, 700]);
  expect([on(out, "old", "2024-05-19"), on(out, "old", "2024-05-20")]).toEqual([1000, 1500]);
});

test("saved balances are never replaced, and a deposit counts from the day it posted, month-end included", () => {
  const snapshots = [
    snap("a", "2026-06-30", 200),
    snap("a", "2026-07-20", 800, false),
    snap("ira", "2026-09-04", 2000, false),
  ];
  expect([...dailyFrom(snapshots)]).toEqual([["a", "2026-07-20"]]);
  const out = calculatedBalances(
    snapshots,
    [
      { id: "a", kind: "investment" },
      { id: "ira", kind: "investment" },
    ],
    [
      row("a", "2026-07-10", 70),
      row("ira", "2026-08-31", 2000),
      row("ira", "2026-09-01", -600, "Investments:Buy"),
    ],
    [
      "2026-07-09",
      "2026-07-10",
      "2026-07-21",
      "2026-08-30",
      "2026-08-31",
      "2026-09-03",
      "2026-09-04",
    ],
  );
  expect(out).toEqual([
    snap("a", "2026-07-09", 200),
    snap("a", "2026-07-10", 270),
    snap("ira", "2026-08-31", 2000),
    snap("ira", "2026-09-03", 2000),
  ]);
  expect(
    calculatedBalances(
      [],
      [{ id: "none", kind: "other" }],
      [row("none", "2024-07-14", -500)],
      ["2024-07-31"],
    ),
  ).toEqual([]);
});

test("the change since the start counts an account from $0 only when its first transaction came later", () => {
  const point = (date: string, ira: number | null) => ({
    date,
    value_cents: 500 + (ira ?? 0),
    balances: [
      { account_id: "bank", value_cents: 500 },
      { account_id: "ira", value_cents: ira },
    ].map((b) => ({ ...b, date, status: "reported" as const, source: null })),
  });
  const from = point("2023-02-28", null),
    to = point("2026-12-26", 80000);
  expect(valueChange(from, to)).toBe(0);
  expect(valueChange(from, to, new Map([["ira", "2026-08-31"]]))).toBe(80000);
  expect(valueChange(from, to, new Map([["ira", "2022-01-01"]]))).toBe(0);
});

import { describe, expect, it } from "vitest";
import { reviewMoney, syncProblems } from "./review";
import type { Db } from "./supabase";

describe("syncProblems", () => {
  const now = Date.parse("2026-10-23T12:00:00Z");
  const acct = (name: string, balance_at: string | null) => ({
    name,
    simplefin_id: name,
    balance_at,
  });
  it("flags accounts missing from the feed, never refreshed, or older than 3 days", () => {
    const out = syncProblems(
      [
        acct("fresh", "2026-10-22T12:00:00Z"),
        acct("old", "2026-10-19T12:00:00Z"),
        acct("never", null),
        acct("gone", "2026-10-23T00:00:00Z"),
      ],
      ["fresh", "old", "never"],
      now,
    );
    expect(out.map((p) => p.name)).toEqual(["old", "never", "gone"]);
    expect(out[2].why).toMatch(/missing/);
  });
  it("skips the feed check when the last run has no account list", () => {
    expect(syncProblems([acct("fresh", "2026-10-22T12:00:00Z")], null, now)).toEqual([]);
  });
});

// Every table returns its canned rows; builder methods just chain.
function fakeDb(rows: Record<string, unknown[]>) {
  return {
    from: (table: string) => {
      const builder: object = new Proxy(
        {},
        {
          get: (_t, name: string) =>
            name === "then"
              ? (ok: (v: unknown) => unknown) =>
                  Promise.resolve({ data: rows[table] ?? [], error: null }).then(ok)
              : () => builder,
        },
      );
      return builder;
    },
  } as unknown as Db;
}

it("lists purchases with more money back than they cost", async () => {
  const over = {
    id: "p1",
    date: "2026-05-12",
    memo: "Alaska Airlines",
    account_id: "a1",
    paid_cents: 12000,
    back_cents: 24000,
    credits: 3,
  };
  const r = await reviewMoney(fakeDb({ over_refunded_purchases: [over] }));
  expect(r.over_refunded).toEqual([over]);
});

it("reports the same attention rows, including money in, without treating income as spending", async () => {
  const rows = [
    { id: "in", date: "2026-05-14", memo: "Zelle", amount_cents: 2000, category: null },
    { id: "out", date: "2026-05-14", memo: "Shop", amount_cents: -1000, category: null },
  ];
  const report = await reviewMoney(fakeDb({ uncategorized_transactions: rows }));
  expect(report.uncategorized_count).toBe(2);
  expect(report.uncategorized).toEqual(rows);
});

it("lists uncategorized incoming money from the shared view", async () => {
  const incoming = {
    id: "new-incoming",
    date: "2026-05-14",
    memo: "Store credit",
    amount_cents: 1000,
    category: null,
    spending_type: "auto",
  };
  const report = await reviewMoney(fakeDb({ uncategorized_transactions: [incoming] }));
  expect(report.uncategorized_count).toBe(1);
  expect(report.uncategorized).toEqual([incoming]);
});

it("stops flagging a double charge once one copy is refunded in full", async () => {
  const charge = {
    account_id: "card",
    date: "2026-06-08",
    memo: "BKG*HTL",
    description: "BKG*HTL",
    amount_cents: -14000,
  };
  const pair = [
    { ...charge, id: "first" },
    { ...charge, id: "second" },
  ];
  expect((await reviewMoney(fakeDb({ transactions: pair }))).possible_duplicates).toHaveLength(1);
  const refund = {
    id: "refund",
    account_id: "card",
    date: "2026-06-20",
    memo: "BKG*HTL",
    description: "BKG*HTL",
    amount_cents: 14000,
    refund_of: "second",
  };
  expect(
    (await reviewMoney(fakeDb({ transactions: [...pair, refund] }))).possible_duplicates,
  ).toEqual([]);
  const partial = { ...refund, amount_cents: 5000 };
  expect(
    (await reviewMoney(fakeDb({ transactions: [...pair, partial] }))).possible_duplicates,
  ).toHaveLength(1);
});

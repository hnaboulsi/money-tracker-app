import { expect, it } from "vitest";
import {
  adjacentPeriod,
  fullyRefunded,
  historyMonths,
  monthSummaries,
  spendingOverview,
  spendingPace,
} from "./spending-overview";
import { spendingScale } from "./chart-scale";
import type { Db } from "./supabase";
const entries = [
  {
    id: "1",
    date: "2026-10-03",
    account_id: "a",
    spent_cents: 10000,
    category: "Food",
    memo: "Dinner",
    note: null,
    refund_of: null,
  },
  {
    id: "2",
    date: "2026-10-06",
    account_id: "a",
    spent_cents: -5000,
    category: "Food",
    memo: "Refund",
    note: null,
    refund_of: "1",
  },
  {
    id: "3",
    date: "2026-10-02",
    account_id: "b",
    spent_cents: 3000,
    category: "Shopping",
    memo: "Shop",
    note: null,
    refund_of: null,
  },
  {
    id: "4",
    date: "2026-09-01",
    account_id: "a",
    spent_cents: 20000,
    category: "Food",
    memo: "Dinner",
    note: null,
    refund_of: null,
  },
];
function fakeDb() {
  return {
    from(table: string) {
      let data: Record<string, unknown>[] =
        table === "spending_entries"
          ? entries
          : table === "transactions"
            ? [
                { id: "1", date: "2026-10-03" },
                { id: "2", date: "2026-09-01" },
              ]
            : [
                {
                  closed: false,
                  expected_cents: 1000,
                  received_cents: 500,
                  purchase_memo: "Hotel",
                },
              ];
      let head = false;
      const chain = {
        select(_?: string, options?: { head?: boolean }) {
          head = !!options?.head;
          return chain;
        },
        gte(k: string, v: string) {
          data = data.filter((r) => String(r[k]) >= v);
          return chain;
        },
        lt(k: string, v: string) {
          data = data.filter((r) => String(r[k]) < v);
          return chain;
        },
        eq(k: string, v: unknown) {
          data = data.filter((r) => r[k] === v);
          return chain;
        },
        is(k: string, v: unknown) {
          data = data.filter((r) => r[k] === v);
          return chain;
        },
        gt(k: string, v: number) {
          data = data.filter((r) => Number(r[k]) > v);
          return chain;
        },
        order() {
          return chain;
        },
        range(from: number, to: number) {
          return Promise.resolve({ data: data.slice(from, to + 1), error: null });
        },
        then(resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) {
          return Promise.resolve({
            data: head ? null : data,
            count: data.length,
            error: null,
          }).then(resolve, reject);
        },
      };
      return chain;
    },
  } as unknown as Db;
}
it("keeps month/year navigation and history anchored to the selected period", () => {
  expect(adjacentPeriod("2026-01", -1)).toBe("2025-12");
  expect(adjacentPeriod("2026", -1)).toBe("2025");
  expect(historyMonths("2025")).toHaveLength(12);
  expect(historyMonths("2025").at(-1)).toBe("2025-12");
  expect(historyMonths("2026-02")).toEqual([
    "2025-09",
    "2025-10",
    "2025-11",
    "2025-12",
    "2026-01",
    "2026-02",
  ]);
  expect(historyMonths("2026-08", "2026-10")).toEqual([
    "2026-05",
    "2026-06",
    "2026-07",
    "2026-08",
    "2026-09",
    "2026-10",
  ]);
  expect(historyMonths("2026-03", "2026-10").at(-1)).toBe("2026-03");
});
it("shares complete scoped net/gross totals, comparisons and history between UI and MCP", async () => {
  const net = await spendingOverview(fakeDb(), "2026-10", "a");
  expect(net.current.total_cents).toBe(5000);
  expect(net.previous.total_cents).toBe(20000);
  expect(net.change_cents).toBe(-15000);
  expect(net.history.at(-1)).toEqual({ month: "2026-10", total_cents: 5000 });
  expect((await spendingOverview(fakeDb(), "2026-10", "a", true)).current.total_cents).toBe(10000);
  expect((await spendingOverview(fakeDb(), "2026", "a")).current.total_cents).toBe(25000);
});
it("scales positive, negative and zero-only charts without dropping net credits", () => {
  for (const values of [
    [10000, 5000],
    [-10000, 4000],
    [0, 0],
    [-500, -100],
  ]) {
    const scale = spendingScale(values);
    expect(scale.max).toBeGreaterThan(scale.min);
    expect(scale.min).toBeLessThanOrEqual(Math.min(0, ...values));
    expect(scale.max).toBeGreaterThanOrEqual(Math.max(0, ...values));
    expect(scale.ticks).toContain(0);
  }
});

it("keeps a value line's scale tight around its readings instead of stretching to zero", () => {
  const scale = spendingScale([1200000, 1250000], false);
  expect(scale.min).toBeGreaterThan(1100000);
  expect(scale.min).toBeLessThanOrEqual(1200000);
  expect(scale.max).toBeGreaterThanOrEqual(1250000);
});

it("reports allocations as accounting entries, preserving one total charge", async () => {
  const original = entries.splice(
    0,
    entries.length,
    {
      id: "split",
      date: "2026-10-03",
      account_id: "a",
      spent_cents: 2500,
      category: "Food",
      memo: "Walmart",
      note: null,
      refund_of: null,
    },
    {
      id: "split",
      date: "2026-10-03",
      account_id: "a",
      spent_cents: 1000,
      category: "Home",
      memo: "Walmart",
      note: null,
      refund_of: null,
    },
    {
      id: "split",
      date: "2026-10-03",
      account_id: "a",
      spent_cents: 500,
      category: "Personal",
      memo: "Walmart",
      note: null,
      refund_of: null,
    },
    {
      id: "refund",
      date: "2026-10-03",
      account_id: "a",
      spent_cents: -500,
      category: "Food",
      memo: "Refund",
      note: null,
      refund_of: "split",
    },
  );
  try {
    const overview = await spendingOverview(fakeDb(), "2026-10", "a");
    expect(overview.current.total_cents).toBe(3500);
    expect(overview.current.categories).toContainEqual({ category: "Food", spent_cents: 2000 });
    expect(overview.history.at(-1)?.total_cents).toBe(3500);
    expect((await spendingOverview(fakeDb(), "2026-10", "a", true)).current.total_cents).toBe(4000);
  } finally {
    entries.splice(0, entries.length, ...original);
  }
});

it("takes the median of the five complete months before the selected month, even outside the visible bars", async () => {
  const original = [...entries];
  entries.splice(
    0,
    entries.length,
    ...[3, 4, 5, 6, 7, 8, 9, 10, 11].map((m) => ({
      id: String(m),
      date: `2026-${String(m).padStart(2, "0")}-03`,
      account_id: "a",
      spent_cents: m * 100,
      category: "Food",
      memo: "Purchase",
      note: null,
      refund_of: null,
    })),
  );
  try {
    const august = await spendingOverview(fakeDb(), "2026-08", "a", false, "2026-11");
    expect(august.median_months).toEqual(["2026-03", "2026-04", "2026-05", "2026-06", "2026-07"]);
    expect(august.median_cents).toBe(500);
    expect(august.history.map((h) => h.month)).toEqual([
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    expect((await spendingOverview(fakeDb(), "2026-11", "a", false, "2026-11")).median_cents).toBe(
      800,
    );
  } finally {
    entries.splice(0, entries.length, ...original);
  }
});

it("a purchase refunded in a later month stays in that month's biggest list when refunds count in the month they arrive", async () => {
  const rows = [
    {
      id: "p",
      amount_cents: -10000,
      refund_of: null,
      date: "2026-10-03",
      pending: false,
      stale: false,
    },
    {
      id: "r",
      amount_cents: 10000,
      refund_of: "p",
      date: "2026-11-04",
      pending: false,
      stale: false,
    },
  ];
  const db = {
    from() {
      let data: Record<string, unknown>[] = rows;
      const q = {
        select: () => q,
        order: () => q,
        in(k: string, v: unknown[]) {
          data = data.filter((r) => v.includes(r[k]));
          return q;
        },
        eq(k: string, v: unknown) {
          data = data.filter((r) => r[k] === v);
          return q;
        },
        gt(k: string, v: number) {
          data = data.filter((r) => Number(r[k]) > v);
          return q;
        },
        lt(k: string, v: string) {
          data = data.filter((r) => String(r[k]) < v);
          return q;
        },
        range: () => Promise.resolve({ data, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok),
      };
      return q;
    },
  } as unknown as Db;
  expect([...(await fullyRefunded(db, ["p"], "2026-11-01"))]).toEqual([]);
  expect([...(await fullyRefunded(db, ["p"], null))]).toEqual(["p"]);
});

it("a year's median uses that year's completed months, or none", async () => {
  const year = await spendingOverview(fakeDb(), "2026", "a", false, "2026-11");
  expect(year.median_months).toEqual([
    "2026-01",
    "2026-02",
    "2026-03",
    "2026-04",
    "2026-05",
    "2026-06",
    "2026-07",
    "2026-08",
    "2026-09",
    "2026-10",
  ]);
  expect(year.median_cents).toBe(0);
  expect((await spendingOverview(fakeDb(), "2026", "a", false, "2026-01")).median_cents).toBeNull();
});
it("summarizes each month of a year against the same month last year", () => {
  const rows = (...r: [string, number, string][]) =>
    r.map(([date, spent_cents, category]) => ({ date, spent_cents, category }));
  const current = rows(
    ["2026-07-03", 5000, "Food:Cafe"],
    ["2026-07-09", -1000, "Food"],
    ["2026-07-20", 2000, "Home"],
    ["2026-12-02", 900, "Food"],
  );
  const previous = rows(
    ["2025-07-10", 1000, "Food"],
    ["2025-07-30", 8000, "Fees"],
    ["2025-12-05", 300, "Food"],
    ["2025-12-29", 7000, "Travel"],
  );
  const months = monthSummaries(current, previous, "2026", "2026-12-27");
  expect(months).toHaveLength(12);
  expect(months[6]).toEqual({
    month: "2026-07",
    through: null,
    total: 6000,
    prior: 9000,
    categories: [
      { name: "Food", cents: 4000, delta: 3000 },
      { name: "Home", cents: 2000, delta: 2000 },
      { name: "Fees", cents: 0, delta: -8000 },
    ],
    rest: null,
  });
  expect(months[11]).toMatchObject({
    through: 27,
    total: 900,
    prior: 300,
    categories: [{ name: "Food", cents: 900, delta: 600 }],
  });
  expect(monthSummaries(current, previous, "2026", "2026-07-15")).toHaveLength(7);
});
it("keeps money back in a month's list, and the list adds up to the total", () => {
  const cents = {
    Food: 20000,
    Auto: 14000,
    Shopping: 7000,
    Bills: 4000,
    Home: 3000,
    Travel: 1000,
    "Annual Fee": -18000,
  };
  const current = Object.entries(cents).map(([category, spent_cents]) => ({
    date: "2026-07-05",
    category,
    spent_cents,
  }));
  const july = monthSummaries(
    current,
    [{ date: "2025-07-05", category: "Travel", spent_cents: 8000 }],
    "2026",
    "2026-12-27",
  )[6];
  expect(july.categories.map((c) => c.name)).toEqual([
    "Food",
    "Auto",
    "Shopping",
    "Travel",
    "Annual Fee",
  ]);
  expect(july.rest).toEqual({ cents: 7000, delta: 7000 });
  expect(july.categories.reduce((s, c) => s + c.cents, july.rest!.cents)).toBe(july.total);
  expect(july.categories.reduce((s, c) => s + c.delta, july.rest!.delta)).toBe(
    july.total - july.prior,
  );
});

it("pace compares like-for-like dates and completed months use full totals", () => {
  const current = [{ date: "2026-08-02", spent_cents: 2500 }],
    prior = [
      { date: "2026-07-02", spent_cents: 1500 },
      { date: "2026-07-30", spent_cents: 4000 },
    ];
  expect(spendingPace(current, prior, "2026-08", "2026-07", "2026-08-14")).toMatchObject({
    amount: 2500,
    comparison: 1500,
    total: 5500,
    delta: 1000,
    day: 14,
    inProgress: true,
  });
  expect(spendingPace(current, prior, "2026-08", "2026-07", "2026-09-14")).toMatchObject({
    comparison: 5500,
    delta: -3000,
    inProgress: false,
  });
});

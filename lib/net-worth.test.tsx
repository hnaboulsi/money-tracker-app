import { beforeEach, expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const state = vi.hoisted(() => ({
  accounts: [] as Record<string, unknown>[],
  snapshots: [] as Record<string, unknown>[],
  transactions: [] as Record<string, unknown>[],
  ranges: [] as number[],
  error: false,
}));
vi.mock("./money", async (orig) => ({
  ...(await orig<typeof import("./money")>()),
  today: () => "2024-06-01",
}));
vi.mock("./supabase", async (orig) => ({
  ...(await orig<typeof import("./supabase")>()),
  accountBalances: async () => state.accounts,
  db: async () => ({
    from: (table: string) => {
      let from = 0,
        to = Infinity;
      let ids: string[] | null = null;
      let after = "",
        since = "",
        until = "9",
        before = "99",
        firsts: Map<string, string> | null = null;
      const q = {
        select: () => q,
        order: () => q,
        lte: (_key: string, value: string) => {
          until = value;
          return q;
        },
        lt: (_key: string, value: string) => {
          before = value;
          return q;
        },
        or: (value: string) => {
          firsts = new Map(
            [...value.matchAll(/account_id\.eq\.([^,]+),date\.lt\.([^)]+)/g)].map((m) => [
              m[1],
              m[2],
            ]),
          );
          return q;
        },
        gte: (_key: string, value: string) => {
          since = value;
          return q;
        },
        eq: (key: string, value: string) => {
          if (key === "account_id") ids = [value];
          return q;
        },
        limit: (n: number) => {
          to = n - 1;
          return q;
        },
        gt: (_key: string, value: string) => {
          after = value;
          return q;
        },
        in: (_key: string, values: string[]) => {
          ids = values;
          return q;
        },
        range: (f: number, t: number) => {
          from = f;
          to = t;
          state.ranges.push(f);
          return q;
        },
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({
            data:
              table === "accounts" || table === "account_balances"
                ? state.accounts
                : table === "transactions"
                  ? state.transactions
                      .filter(
                        (t) =>
                          (ids
                            ? ids.includes(String(t.account_id))
                            : String(t.date) < (firsts?.get(String(t.account_id)) ?? "")) &&
                          String(t.date) < before &&
                          String(t.date) > after &&
                          String(t.date) >= since &&
                          String(t.date) <= until,
                      )
                      .slice(from, to + 1)
                  : state.snapshots
                      .filter((r) => !ids || ids.includes(String(r.account_id)))
                      .slice(from, to + 1),
            error: state.error ? { message: "Read failed" } : null,
          }).then(resolve),
      };
      return q;
    },
  }),
}));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
import { db } from "./supabase";
import { fmt } from "./money";
import { readSummary } from "./mcp/test-tools";
import { netWorth, netWorthOn } from "./net-worth";
import NetWorth from "@/app/(app)/net-worth/page";
beforeEach(() => {
  state.error = false;
  state.ranges = [];
  state.transactions = [];
  state.accounts = [
    {
      id: "a",
      name: "Visible bank",
      kind: "checking",
      balance_cents: 1000,
      balance_complete: true,
      balance_at: "2024-06-01T19:00:00Z",
      hidden: false,
    },
    {
      id: "b",
      name: "Old savings",
      kind: "savings",
      balance_cents: 0,
      balance_complete: false,
      hidden: true,
    },
    {
      id: "placeholder",
      name: "Bookkeeping",
      balance_cents: -400,
      balance_complete: false,
      hidden: true,
    },
  ];
  state.snapshots = [
    {
      account_id: "a",
      date: "2024-05-31",
      value_cents: 1000,
      estimated: false,
      source: "simplefin",
    },
    {
      account_id: "b",
      date: "2024-05-31",
      value_cents: 2000,
      estimated: true,
      source: "simplefin",
    },
  ];
});
test("loader retains historical-only accounts; the chart, table and a month's days use the same sum", async () => {
  const result = await netWorth();
  expect(result.accounts.map((a) => a.id)).toEqual(["a", "b"]);
  expect(result.points[0]).toMatchObject({ value_cents: 3000, estimated: true });
  const html = renderToStaticMarkup(
    await NetWorth({ searchParams: Promise.resolve({ month: "2024-05" }) } as never),
  );
  expect(html).toContain("Old savings");
  expect(html).toContain("May 31, 2024");
  expect(html).toContain("/net-worth?month=2024-05");
  expect(html).toContain("$30.00");
  expect(html).not.toContain("Bookkeeping");
});
test("reads beyond PostgREST's 1000-row cap instead of silently losing the oldest or newest accounts", async () => {
  const first = state.snapshots[0];
  state.snapshots = Array.from({ length: 1000 }, (_, i) => ({
    ...first,
    date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10),
  }));
  state.snapshots.push({ account_id: "b", date: "2024-05-31", value_cents: 2000, estimated: true });
  expect((await netWorth()).points.find((p) => p.date === "2024-05-31")?.value_cents).toBe(3000);
  expect(state.ranges).toEqual([0, 1000]);
});
test("read failures do not silently become zero net worth", async () => {
  state.error = true;
  await expect(netWorth()).rejects.toThrow("Read failed");
});

test("navigation loads only historical-only account snapshots and agrees with the full chart's current point", async () => {
  const full = await netWorth();
  const navigation = await netWorth(false);
  expect(navigation.points.at(-1)).toEqual(full.points.at(-1));
  expect(navigation.snapshots.every((s) => s.account_id === "b")).toBe(true);
});

test("an old account last read at $0 with nothing posted since doesn't make today's total an estimate", async () => {
  state.snapshots = [
    {
      account_id: "a",
      date: "2024-05-31",
      value_cents: 1000,
      estimated: false,
      source: "simplefin",
    },
    { account_id: "b", date: "2023-01-31", value_cents: 0, estimated: true },
  ];
  const today = (await netWorth()).points.at(-1)!;
  expect(today).toMatchObject({ value_cents: 1000, estimated: false });
  expect(today.balances?.find((b) => b.account_id === "b")).toMatchObject({ status: "settled" });
  // something posted after that reading: the $0 may be out of date, so it's carried (the total itself is unchanged)
  state.transactions = [{ account_id: "b", date: "2023-03-02" }];
  expect((await netWorth()).points.at(-1)).toMatchObject({ value_cents: 1000, estimated: true });
});

test("a busy account doesn't make every other $0 account an estimate", async () => {
  state.accounts.push({
    id: "c",
    name: "Busy",
    kind: "checking",
    balance_cents: 0,
    balance_complete: false,
    hidden: false,
  });
  state.snapshots = [
    {
      account_id: "a",
      date: "2024-05-31",
      value_cents: 1000,
      estimated: false,
      source: "simplefin",
    },
    { account_id: "b", date: "2023-01-31", value_cents: 0, estimated: true },
    { account_id: "c", date: "2024-05-01", value_cents: 0, estimated: true },
  ];
  state.transactions = Array.from({ length: 1000 }, (_, i) => ({
    account_id: "c",
    date: new Date(Date.UTC(2023, 3, 1) + Math.floor(i / 4) * 864e5).toISOString().slice(0, 10),
  }));
  const balances = (await netWorth()).points.at(-1)!.balances!;
  expect(balances.find((b) => b.account_id === "b")).toMatchObject({ status: "settled" });
  expect(balances.find((b) => b.account_id === "c")).toMatchObject({ status: "settled" });
});

test("a past month is worked out day by day from posted rows, and leaves out empty accounts", async () => {
  state.snapshots = [
    { account_id: "a", date: "2024-04-30", value_cents: 5000, estimated: true },
    { account_id: "a", date: "2024-05-31", value_cents: 1000, estimated: true },
    { account_id: "b", date: "2024-04-30", value_cents: 0, estimated: true },
    { account_id: "b", date: "2024-05-31", value_cents: 0, estimated: true },
  ];
  state.transactions = [
    { account_id: "a", date: "2024-05-14", amount_cents: -4000, category: "Food" },
  ];
  const html = async (day: string) =>
    renderToStaticMarkup(
      await NetWorth({ searchParams: Promise.resolve({ month: "2024-05", day }) } as never),
    );
  expect(await html("2024-05-13")).toMatch(/Visible bank<\/td><td[^>]*>\$50\.00/);
  const after = await html("2024-05-14");
  expect(after).toMatch(/Visible bank<\/td><td[^>]*>\$10\.00/);
  expect(after).not.toContain("Old savings");
  expect(after).toContain("−$40.00 in May 2024");
});
test("a month outside the history falls back to the whole chart", async () => {
  for (const month of ["1999-01", "2030-01", "nope"])
    expect(
      renderToStaticMarkup(await NetWorth({ searchParams: Promise.resolve({ month }) } as never)),
    ).not.toContain("day-balances");
});
test("no accounts yet shows an empty page, not an error", async () => {
  state.accounts = [];
  state.snapshots = [];
  expect(
    renderToStaticMarkup(await NetWorth({ searchParams: Promise.resolve({}) } as never)),
  ).toContain("No account balances yet.");
});
test("a deposit posted before the account's first saved balance counts from its own day, month-end included", async () => {
  state.accounts = [
    {
      id: "a",
      name: "Bank",
      kind: "checking",
      balance_cents: 4000,
      balance_complete: true,
      balance_at: "2024-06-01T19:00:00Z",
      hidden: false,
    },
    {
      id: "ira",
      name: "IRA",
      kind: "investment",
      balance_cents: 1000,
      balance_complete: true,
      balance_at: "2024-06-01T19:00:00Z",
      hidden: false,
    },
  ];
  state.snapshots = [
    { account_id: "a", date: "2024-04-30", value_cents: 5000 },
    { account_id: "a", date: "2024-05-31", value_cents: 4000 },
    { account_id: "ira", date: "2024-06-01", value_cents: 1000 },
  ];
  state.transactions = [
    { account_id: "ira", date: "2024-05-31", amount_cents: 1000, category: "Transfer" },
  ];
  expect(
    (await netWorthOn(["2024-04-30", "2024-05-31", "2024-06-01"])).map((p) => p.value_cents),
  ).toEqual([5000, 5000, 5000]);
  expect((await netWorthOn(["2024-05-30", "2024-05-31"])).map((p) => p.value_cents)).toEqual([
    5000, 5000,
  ]);
});
test("the page and the connector agree on a month-end, a mid-month day in 2024 and today", async () => {
  state.accounts = [
    {
      id: "a",
      name: "Bank",
      kind: "checking",
      balance_cents: 4000,
      balance_complete: true,
      balance_at: "2024-06-01T19:00:00Z",
      hidden: false,
    },
    {
      id: "ira",
      name: "IRA",
      kind: "investment",
      balance_cents: 1100,
      balance_complete: true,
      balance_at: "2024-06-01T19:00:00Z",
      hidden: false,
    },
  ];
  state.snapshots = [
    { account_id: "a", date: "2024-04-30", value_cents: 9000 },
    { account_id: "a", date: "2024-05-31", value_cents: 4000 },
    { account_id: "ira", date: "2024-06-01", value_cents: 1100 },
  ];
  state.transactions = [
    { account_id: "a", date: "2024-05-14", amount_cents: -4000, category: "Food" },
    { account_id: "a", date: "2024-05-31", amount_cents: -1000, category: "Transfer" },
    { account_id: "ira", date: "2024-05-31", amount_cents: 1000, category: "Transfer" },
  ];
  const connector = async (date?: string) =>
    (await readSummary(await db(), "get_net_worth", { date })) as {
      date: string;
      value_cents: number;
      change_since_first_cents: number;
      month_ends: { date: string; value_cents: number }[];
    };
  for (const [date, cents] of [
    ["2024-05-31", 5000],
    ["2024-05-14", 5000],
    ["2024-05-13", 9000],
    ["2024-06-01", 5100],
  ] as const) {
    const page = renderToStaticMarkup(
      await NetWorth({
        searchParams: Promise.resolve({ month: date.slice(0, 7), day: date }),
      } as never),
    );
    expect(await connector(date)).toMatchObject({ date, value_cents: cents });
    expect(page).toContain(`<td>Net worth</td><td class="text-right">${fmt(cents)}</td>`);
  }
  const now = await connector();
  expect(now).toMatchObject({
    date: "2024-06-01",
    value_cents: (await netWorth(false)).points.at(-1)!.value_cents,
    change_since_first_cents: -3900,
  });
  expect(
    renderToStaticMarkup(await NetWorth({ searchParams: Promise.resolve({}) } as never)),
  ).toContain("−$39.00 since Apr 30, 2024");
  expect(now.month_ends.map((m) => [m.date, m.value_cents])).toEqual([
    ["2024-04-30", 9000],
    ["2024-05-31", 5000],
    ["2024-06-01", 5100],
  ]);
  await expect(connector("2024-03-31")).rejects.toThrow(
    "No balances on or before 2024-03-31; the first are from 2024-04-30",
  );
});

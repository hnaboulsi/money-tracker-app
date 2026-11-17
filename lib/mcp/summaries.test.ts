import { prerender } from "react-dom/static";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { OWNER_NAME } from "../owner";
import type { Db } from "../supabase";
vi.mock("@/app/actions", () =>
  Object.fromEntries(
    [
      "saveCard",
      "removeRecord",
      "saveSubscription",
      "saveTrip",
      "saveTripItem",
      "setFlightTrip",
      "setTripTransaction",
      "quickEdit",
      "addIou",
      "deleteIou",
      "editIou",
      "editPerson",
      "settleUp",
      "closeFollowup",
      "editFollowup",
      "reconcileReceipt",
      "undoReceipt",
      "addBenefitUse",
      "addCreditUse",
      "editBenefitUse",
      "editCreditUse",
      "deleteCreditUse",
      "deleteTravelCredit",
      "saveBenefit",
      "saveTravelCredit",
      "deleteFlight",
      "saveFlight",
      "setFlightTrip",
    ].map((k) => [k, vi.fn()]),
  ),
);
const state = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  calls: [] as unknown[],
}));
vi.mock("../supabase", async (orig) => ({
  ...(await orig<typeof import("../supabase")>()),
  tokenDb: () => fakeDb(),
  db: async () => fakeDb(),
}));
const runSync = vi.hoisted(() => vi.fn(async () => ({ inserted: 1, merged: 0, error: null })));
vi.mock("../sync/run", async (orig) => ({
  ...(await orig<typeof import("../sync/run")>()),
  runSync,
}));
vi.mock("@supabase/supabase-js", async (orig) => ({
  ...(await orig<typeof import("@supabase/supabase-js")>()),
  createClient: () => ({
    auth: {
      getClaims: async (token: string) => ({
        data: { claims: { sub: token, client_id: "claude" } },
        error: null,
      }),
      getUser: async (token: string) => ({ data: { user: { id: token } }, error: null }),
    },
  }),
}));
function fakeDb() {
  return {
    from(table: string) {
      let rows = state.rows[table] ?? [],
        first = 0,
        last = 999;
      const q = {
        select: () => q,
        or: () => q,
        order: () => q,
        not: () => q,
        limit: () => q,
        is(k: string, v: unknown) {
          rows = rows.filter((r) => r[k] === v);
          return q;
        },
        gt(k: string, v: number) {
          rows = rows.filter((r) => Number(r[k]) > v);
          return q;
        },
        eq(k: string, v: unknown) {
          rows = rows.filter((r) => r[k] === v);
          return q;
        },
        in(k: string, v: unknown[]) {
          rows = rows.filter((r) => v.includes(r[k]));
          return q;
        },
        lt(k: string, v: number) {
          rows = rows.filter((r) => Number(r[k]) < v);
          return q;
        },
        gte(k: string, v: string) {
          rows = rows.filter((r) => String(r[k]) >= v);
          return q;
        },
        range(f: number, t: number) {
          first = f;
          last = t;
          return q;
        },
        single: async () => ({ data: rows[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then(ok: (v: unknown) => unknown) {
          return Promise.resolve({ data: rows.slice(first, last + 1), error: null }).then(ok);
        },
      };
      return q;
    },
    rpc(name: string, args: unknown) {
      state.calls.push([name, args]);
      return Promise.resolve({ data: "log-id", error: null });
    },
  } as unknown as Db;
}
let POST: typeof import("../../app/api/mcp/route").POST;
beforeAll(async () => {
  vi.stubEnv("OWNER_ID", "owner");
  ({ POST } = await import("../../app/api/mcp/route"));
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  state.rows = {};
  state.calls = [];
});
async function call(name: string, args: unknown, token = "owner") {
  const res = await POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
  );
  const body = await res.text();
  if (res.status !== 200) return { status: res.status };
  const payload = JSON.parse(
    res.headers.get("content-type")?.includes("text/event-stream")
      ? body
          .split("\n")
          .find((l) => l.startsWith("data:"))!
          .slice(5)
      : body,
  );
  return { status: res.status, ...payload };
}
const id = "00000000-0000-4000-8000-000000000001";
const transaction = {
  id: "buy",
  date: "2026-10-05",
  memo: "Annual fee",
  note: null,
  account_id: "a",
  amount_cents: -25000,
  category: "Credit Card Annual Fee",
  refund_kind: null,
  refund_of: null,
  tags: [],
  spending_type: "auto",
  pending: false,
  stale: false,
};
it("serves card and Credits totals through the actual MCP wire without duplicating bonus purchases, including pages after 1,000", async () => {
  state.rows.cards = [
    {
      id,
      name: "Travel Card",
      account_id: "a",
      closed_on: null,
      open_date: "2026-01-01",
      bonus_on: null,
      bonus_min_spend_cents: 300000,
      bonus_deadline: "2026-12-31",
    },
  ];
  state.rows.transactions = Array.from({ length: 1001 }, (_, n) => ({
    ...transaction,
    id: `fee-${n}`,
    amount_cents: -200,
  }));
  const r = await call("get_cards", {});
  const result = JSON.parse(r.result.content[0].text);
  expect(result.cards[0].value).toEqual({
    net_cost_cents: 200200,
    credits_cents: 0,
    spent_cents: 0,
    fee_missing_cents: 0,
  });
  expect(result.credit_sections[0].fees_net_cents).toBe(200200);
  expect(state.calls).toEqual([]);
});
it("serves subscription payments and cancellation through the shared summary", async () => {
  state.rows.subscriptions = [
    {
      id,
      name: "Example plan",
      amount_cents: 1500,
      interval: "monthly",
      match: "example",
      cancelled_on: "2026-10-20",
    },
  ];
  state.rows.transactions = [
    { ...transaction, memo: "Example", description: "EXAMPLE SUBSCRIPTION", amount_cents: -1500 },
  ];
  const r = await call("get_subscriptions", {});
  const result = JSON.parse(r.result.content[0].text);
  expect(result).toMatchObject({
    annual_cents: 0,
    monthly_cents: 0,
    subscriptions: [{ next: "2026-11-05", charges: [{ amount_cents: -1500 }] }],
  });
});
it("serves the corrected trip result through MCP, excluding cancelled credits and forgiven shares", async () => {
  state.rows.trips = [
    {
      id,
      name: "Example trip",
      starts_on: null,
      ends_on: null,
      cancelled: false,
      transaction_ids: ["buy"],
    },
  ];
  state.rows.flights = [
    {
      id: "old",
      trip_id: id,
      status: "cancelled",
      transaction_ids: [],
      cash_cents: 0,
      extras_cents: 0,
      points: null,
      program: "",
    },
  ];
  state.rows.travel_credit_uses = [
    { id: "use", trip_id: id, flight_id: "old", amount_cents: 6000 },
  ];
  state.rows.transactions = [{ ...transaction, amount_cents: -8000 }];
  state.rows.ious = [
    {
      id: "owed",
      transaction_id: "buy",
      amount_cents: 3000,
      payment_id: null,
      cash: false,
      pledge: false,
    },
    {
      id: "forgiven",
      transaction_id: "buy",
      amount_cents: -3000,
      payment_id: null,
      cash: false,
      pledge: false,
    },
  ];
  const r = await call("get_trip", { id });
  expect(JSON.parse(r.result.content[0].text).totals).toMatchObject({
    credits_cents: 0,
    out_of_pocket_cents: 8000,
  });
});
it("logs sync review writes with the captured baseline and explicit keep-separate choice", async () => {
  state.rows.sync_match_reviews = [{ id, status: "open", pending: false }];
  const r = await call("resolve_sync_match", { review_id: id, candidate_id: null });
  expect(r.result.isError).not.toBe(true);
  expect(state.calls).toEqual([
    [
      "log_and_apply",
      expect.objectContaining({
        p_tool: "resolve_sync_match",
        p_args: { review_id: id, candidate_id: null },
        p_before: { id, status: "open", pending: false },
      }),
    ],
  ]);
});
it("requires an explicit sync resolution and rejects non-owner calls", async () => {
  await call("resolve_sync_match", { review_id: id });
  expect(state.calls).toEqual([]);
  expect((await call("get_cards", {}, "another-user")).status).toBe(401);
});
it("rejects cash plus a bank payment", async () => {
  const bad = await call("settle_person", { person_id: id, transaction_id: id, cash: true });
  expect(bad.error || bad.result?.isError).toBeTruthy();
  expect(state.calls).toEqual([]);
});

it("renders Cards and Credits with the same corrected totals exposed over MCP", async () => {
  state.rows.cards = [
    {
      id,
      name: "Travel Card",
      account_id: "a",
      closed_on: null,
      open_date: "2026-01-01",
      bonus_on: null,
      bonus_min_spend_cents: 300000,
      bonus_deadline: "2026-12-31",
      annual_fee_cents: 25000,
      fee_date: null,
    },
  ];
  state.rows.transactions = [transaction];
  const { default: Cards } = await import("../../app/(app)/cards/page");
  const { default: Credits } = await import("../../app/(app)/credits/page");
  for (const page of [
    Cards({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }),
    Credits(),
  ]) {
    const { prelude } = await prerender(await page);
    const html = (await new Response(prelude).text()).replace(/<!-- -->/g, "");
    expect(html).toContain("$250.00");
    expect(html).not.toContain("$500.00");
  }
});

it("updates the completed-followup preference through MCP without changing refund timing", async () => {
  state.rows.app_settings = [
    { id: true, refunds_in_purchase_month: true, show_completed_followups: false },
  ];
  const result = await call("update_settings", { show_completed_followups: true });
  expect(result.result.isError).not.toBe(true);
  expect(state.calls).toEqual([
    [
      "log_and_apply",
      expect.objectContaining({
        p_tool: "update_settings",
        p_args: { show_completed_followups: true },
        p_before: { id: true, refunds_in_purchase_month: true, show_completed_followups: false },
      }),
    ],
  ]);
});
it("moves fully received and closed follow-ups into Done, retaining partial amounts in pending", async () => {
  const base = {
    purchase_date: "2026-01-01",
    purchase_account_id: "a",
    purchase_id: "buy",
    refund_kind: "refund",
    due_on: "2027-01-01",
    expected_cents: 2500,
    memo: "",
    closed: false,
  };
  state.rows.followup_status = [
    { ...base, id: "complete", purchase_memo: "Complete purchase", received_cents: 2500 },
    { ...base, id: "partial", purchase_memo: "Partial purchase", received_cents: 900 },
    { ...base, id: "closed", purchase_memo: "Closed purchase", received_cents: 0, closed: true },
  ];
  state.rows.app_settings = [{ show_completed_followups: false }];
  const { Followups } = await import("../../components/followups");
  const render = async () => {
    const { prelude } = await prerender(await Followups({}));
    return (await new Response(prelude).text()).replace(/<!-- -->/g, "");
  };
  let html = await render();
  expect(html.indexOf("Partial purchase")).toBeLessThan(html.indexOf("Done (2)"));
  expect(html).not.toContain("Complete purchase");
  expect(html).not.toContain("Closed purchase");
  expect(html).not.toContain('<details open="">');
  state.rows.app_settings = [{ show_completed_followups: true }];
  html = await render();
  expect(html).toMatch(/<details[^>]*open=""/);
  state.rows.followup_status[0].received_cents = 700;
  html = await render();
  expect(html.indexOf("Complete purchase")).toBeLessThan(html.indexOf("Done (1)"));
});
it("separates wallet types and describes non-travel redemptions without a missing booking", async () => {
  const base = {
    remaining_cents: 4000,
    amount_cents: 4000,
    expires_on: null,
    expiry_status: "no_expiration",
    owner: OWNER_NAME,
    kind: "refund",
    name: "",
    cost_cents: null,
  };
  state.rows.travel_credit_status = [
    { ...base, id: "travel", issuer: "Airline", type: "travel" },
    { ...base, id: "gift", issuer: "Shop", type: "gift_card" },
  ];
  state.rows.travel_credit_uses = [
    {
      id: "use",
      credit_id: "gift",
      amount_cents: 700,
      used_on: "2026-10-05",
      created_at: "2026-10-05",
      flight_id: null,
      trip_id: null,
      memo: "Household purchase",
      expense_category: "Home",
    },
  ];
  const { default: Wallet } = await import("../../app/(app)/wallet/page");
  const { prelude } = await prerender(
    await Wallet({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }),
  );
  const html = await new Response(prelude).text();
  expect(html).toContain('aria-label="Travel"');
  expect(html).toContain('aria-label="Gift cards &amp; store credit"');
  expect(html).not.toContain("Household purchase");
  expect(html).not.toContain("<form");
  expect(html).not.toContain("not a recorded booking");
  expect(html).not.toContain('value="gift_card"');
  expect(html).not.toContain('value="store_credit"');
});

it("syncs every account, or only the one named", async () => {
  state.rows.accounts = [
    { id, name: "Harbor Checking" },
    { id: "other", name: "Harbor Credit" },
  ];
  await call("sync_now", {});
  expect(runSync).toHaveBeenLastCalledWith(expect.anything(), { trigger: "mcp" });
  await call("sync_now", { account: "checking" });
  expect(runSync).toHaveBeenLastCalledWith(expect.anything(), { trigger: "mcp", accountId: id });
  await call("sync_now", { account: "harbor" });
  expect(runSync).toHaveBeenCalledTimes(2);
});

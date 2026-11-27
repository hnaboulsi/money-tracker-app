import fs from "node:fs";
const base = process.env.TEST_BASE_URL;
if (!base || !["127.0.0.1", "localhost"].includes(new URL(base).hostname))
  throw Error("Local app required");
const auth = await fetch(
  process.env.NEXT_PUBLIC_SUPABASE_URL + "/auth/v1/token?grant_type=password",
  {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "owner@example.test",
      password: "test-password",
    }),
  },
).then((r) => r.json());
let seq = 0;
const results = [];
async function rpc(method, params, token = auth.access_token) {
  const r = await fetch(base + "/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++seq, method, params }),
  });
  const body = await r.text();
  if (!r.ok) return { http: r.status, body };
  const payload = r.headers.get("content-type")?.includes("text/event-stream")
    ? JSON.parse(
        body
          .split("\n")
          .find((l) => l.startsWith("data:"))
          .slice(5),
      )
    : JSON.parse(body);
  return payload;
}
const listed = await rpc("tools/list", {});
if (!listed.result?.tools) throw Error(JSON.stringify(listed));
fs.writeFileSync(
  `${process.env.TMPDIR ?? "/tmp"}/mcp-tools-inventory.json`,
  JSON.stringify(listed.result.tools, null, 2),
);
console.log("MCP tools:", listed.result.tools.length);
const id = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const reads = {
  get_cards: {},
  get_trip: { id: id(70) },
  get_subscriptions: {},
  get_net_worth: {},
  get_wallet: {},
  get_spending: { month: "2026-11" },
  get_income: { month: "2026-11" },
  review_money: {},
  search_transactions: {},
  get_transaction: { id: id(10) },
  list_categories: {},
  detect_recurring_charges: {},
  query: { sql: "select count(*) as n from transactions" },
};
for (const t of listed.result.tools) {
  const required = t.inputSchema.required ?? [];
  let invalid;
  if (required.length) invalid = Object.fromEntries(required.map((k) => [k, {}]));
  else {
    const props = t.inputSchema.properties ?? {};
    const key = Object.keys(props).find((k) => props[k].type !== "object");
    if (key) invalid = { [key]: {} };
  }
  if (invalid) {
    const r = await rpc("tools/call", { name: t.name, arguments: invalid });
    const ok = !!r.error || r.result?.isError === true;
    results.push({ tool: t.name, case: "invalid-input", passed: ok });
    console.log(ok ? "PASS" : "FAIL", t.name, "invalid-input");
  }
  if (t.name in reads) {
    const r = await rpc("tools/call", {
      name: t.name,
      arguments: reads[t.name],
    });
    const ok = !!r.result && !r.result.isError;
    results.push({ tool: t.name, case: "read", passed: ok });
    console.log(ok ? "PASS" : "FAIL", t.name, "read", ok ? "" : JSON.stringify(r));
  }
}
const denied = await rpc("tools/list", {}, null);
results.push({ tool: "auth", case: "no-token", passed: denied.http === 401 });
// Every supported mutation is invoked only inside the disposable database.
const { default: postgres } = await import("postgres");
const db = postgres(process.env.TEST_DATABASE_URL, { max: 1 });
const key = async (table, column, value) =>
  (await db`select id from ${db(table)} where ${db(column)}=${value} order by id limit 1`)[0]?.id;
const seen = new Set(Object.keys(reads));
async function step(name, args, check, expectedError = false) {
  try {
    const payload = typeof args === "function" ? await args() : args;
    const r = await rpc("tools/call", { name, arguments: payload });
    let ok = expectedError
      ? !!r.error || r.result?.isError === true
      : !!r.result && !r.result.isError;
    if (ok && check) ok = await check(r);
    results.push({
      tool: name,
      case: expectedError ? "runtime-error" : "valid-write",
      passed: !!ok,
    });
    seen.add(name);
    console.log(ok ? "PASS" : "FAIL", name, "workflow", ok ? "" : JSON.stringify(r).slice(0, 600));
    return r;
  } catch (e) {
    results.push({
      tool: name,
      case: "valid-write",
      passed: false,
      error: e.message,
    });
    console.log("FAIL", name, e.message);
  }
}
await step(
  "save_account",
  { name: "MCP Account", kind: "cash", last4: "4321" },
  async () => !!(await key("accounts", "name", "MCP Account")),
);
await step(
  "add_transaction",
  {
    account: "MCP Account",
    amount: -12.34,
    memo: "MCP Store",
    date: "2026-11-10",
    note: "MCP purchase",
  },
  async () => !!(await key("transactions", "memo", "MCP Store")),
);
const purchase = await key("transactions", "memo", "MCP Store");
await step("edit_transactions", { changes: [{ id: purchase, category: "MCP Category" }] });
await step("rename_category", { from: "MCP Category", to: "MCP Renamed" });
await step("merge_categories", { from: ["MCP Renamed"], into: "Food" });
await step("save_account", { name: "Unused MCP Account", kind: "checking" });
await step(
  "delete_rows",
  { table: "accounts", ids: [await key("accounts", "name", "Unused MCP Account")] },
  async () => !(await key("accounts", "name", "Unused MCP Account")),
);
await step(
  "save_account",
  { account: "MCP Account", include_pending: true, sync_start: "2026-01-01", last4: null },
  async () => {
    const a = (
      await db`select last4, include_pending, sync_start::text, kind from accounts where name='MCP Account'`
    )[0];
    return (
      a.last4 === null && a.include_pending && a.sync_start === "2026-01-01" && a.kind === "cash"
    );
  },
);
await step(
  "save_account",
  { name: "MCP Fed Account", kind: "checking", simplefin_id: "mcp-feed" },
  async () =>
    (await db`select sync_start from accounts where simplefin_id='mcp-feed'`)[0]?.sync_start !=
    null,
);
await step("save_account", { account: "MCP Account", simplefin_id: "mcp-feed" }, null, true);
await db`update accounts set simplefin_id=null where simplefin_id='mcp-feed'`;
await step(
  "update_settings",
  { refunds_in_purchase_month: false },
  async () =>
    (await db`select refunds_in_purchase_month from app_settings`)[0].refunds_in_purchase_month ===
    false,
);
await step(
  "edit_transactions",
  { changes: [{ id: purchase, note: "MCP edited", tags: ["mcp"] }] },
  async () =>
    (await db`select note from transactions where id=${purchase}`)[0].note === "MCP edited",
);
const editLog = (
  await db`select id from change_log where tool='edit_transactions' order by created_at desc limit 1`
)[0]?.id;
await step(
  "undo_change",
  { change_id: editLog },
  async () =>
    (await db`select note from transactions where id=${purchase}`)[0].note === "MCP purchase",
);
await step(
  "set_transaction_splits",
  {
    transaction_id: purchase,
    allocations: [
      { category: "Food", amount: 10 },
      { category: "Shopping", amount: 2.34 },
    ],
  },
  async () =>
    (
      await db`select count(*)::int n from transaction_allocations where transaction_id=${purchase}`
    )[0].n === 2,
);
await step("set_transaction_splits", {
  transaction_id: purchase,
  allocations: [],
});
await step("allocate_shared_expense", {
  transaction_id: purchase,
  shares: [{ person: "MCP Shared", amount: 5 }],
  memo: "Shared item",
});
await step("save_iou", {
  person: "MCP Friend",
  amount: -2,
  date: "2026-11-10",
  memo: "MCP adjustment",
});
await step("save_iou", { id: id(23), amount: -34.5, memo: "MCP IOU edited" });
await step(
  "save_iou",
  { id: id(23), date: "2026-11-10" },
  async () => (await db`select memo from ious where id=${id(23)}`)[0].memo === "MCP IOU edited",
);
// Record payment: part of what one purchase owes, forgiven and then in cash, with a note
const openOn = async () =>
  Number((await db`select sum(amount_cents) n from ious where transaction_id=${purchase}`)[0].n);
const sharer = await key("people", "name", "MCP Shared");
await step(
  "settle_person",
  { person_id: sharer, method: "forgive", purchases: [purchase], amount: 1, memo: "MCP let go" },
  async () =>
    (await openOn()) === 400 &&
    (await db`select cash from ious where memo='MCP let go'`)[0].cash === false,
);
await step(
  "settle_person",
  { person_id: sharer, method: "cash", purchases: [purchase], amount: 1.5 },
  async () => (await openOn()) === 250,
);
await step(
  "settle_person",
  { person_id: sharer, method: "cash", purchases: [purchase], amount: 99 },
  async () => (await openOn()) === 250,
  true,
);
await step(
  "settle_person",
  { person_id: sharer, method: "cash", memo: "MCP all paid" },
  async () => (await openOn()) === 0,
);
await step("edit_person", { id: id(21), name: "MCP Theo" });
await step(
  "settle_person",
  { person_id: id(21), method: "forgive" },
  async () =>
    (await db`select balance_cents from person_balances where id=${id(21)}`)[0].balance_cents ===
      "0" ||
    Number(
      (await db`select balance_cents from person_balances where id=${id(21)}`)[0].balance_cents,
    ) === 0,
);
await step(
  "record_repayment",
  {
    payment_id: id(13),
    person: "Test Maya",
    allocations: [{ purchase_id: id(10), amount: 10 }],
  },
  async () => (await db`select count(*)::int n from ious where payment_id=${id(13)}`)[0].n === 1,
);
await step("save_subscription", {
  name: "MCP Subscription",
  amount: 3.99,
  interval: "monthly",
  match: "MCP Subscription",
});
const sub = await key("subscriptions", "name", "MCP Subscription");
await step(
  "delete_rows",
  { table: "subscriptions", ids: [sub] },
  async () => !(await key("subscriptions", "id", sub)),
);
const archive = (
  await db`select id from archive where table_name='subscriptions' and row->>'id'=${sub} order by archived_at desc limit 1`
)[0]?.id;
await step(
  "restore_archived",
  { archive_id: archive },
  async () => !!(await key("subscriptions", "id", sub)),
);
await step("save_holding", {
  account: "Test Investments",
  symbol: "MCPTST",
  shares: 2,
  cost_basis: 20,
  market_value: 25,
});
const position = await key("holdings", "symbol", "MCPTST");
await step(
  "save_holding",
  { account: "Test Investments", symbol: "mcptst", shares: 3, market_value: null },
  async () => {
    const h = (
      await db`select shares, cost_basis_cents, market_value_cents from holdings where id=${position}`
    )[0];
    return (
      Number(h.shares) === 3 && Number(h.cost_basis_cents) === 2000 && h.market_value_cents === null
    );
  },
);
await step("save_holding", { id: position, symbol: "MCPNEW", account: "MCP Account" }, async () => {
  const h = (await db`select symbol, account_id from holdings where id=${position}`)[0];
  return h.symbol === "MCPNEW" && h.account_id === (await key("accounts", "name", "MCP Account"));
});
await step("save_points", {
  programs: [{ program: "MCP Miles", balance: 1000, expires_on: "2027-12-31" }],
});
await step(
  "save_points",
  {
    programs: [
      { program: "MCP Miles", balance: 1500 },
      { program: "MCP Other", balance: 0 },
    ],
  },
  async () =>
    (await db`select balance, expires_on::text from points_programs where name='MCP Miles'`)[0]
      .expires_on === "2027-12-31",
);
await step(
  "save_points",
  { programs: [{ program: "MCP Other", rename: "MCP Renamed Miles" }] },
  async () => !!(await key("points_programs", "name", "MCP Renamed Miles")),
);
await step(
  "save_card",
  {
    name: "MCP Card",
    annual_fee: 95,
    memo: "MCP card",
  },
  async () => (await db`select color from cards where name='MCP Card'`)[0].color !== "#8E8E93",
);
await step(
  "save_card",
  { id: await key("cards", "name", "MCP Card"), color: "#123456" },
  async () => {
    const c = (await db`select color, memo, annual_fee_cents from cards where name='MCP Card'`)[0];
    return c.color === "#123456" && c.memo === "MCP card" && Number(c.annual_fee_cents) === 9500;
  },
);
await step("add_inquiries", {
  inquiries: [
    {
      date: "2026-11-10",
      lender: "MCP Lender",
      bureaus: ["experian", "equifax"],
    },
  ],
});
await step("edit_inquiry", {
  id: id(91),
  bureau: "transunion",
  memo: "MCP inquiry",
});
await step("save_card_statement", {
  account_id: id(2),
  closes_on: "2026-11-01",
  due_on: "2026-11-25",
  balance: 50,
  autopay: "off",
});
const statement = (
  await db`select id from card_statements where account_id=${id(2)} and closes_on='2026-11-01'`
)[0]?.id;
await step("save_card_payment", {
  statement_id: statement,
  amount: 10,
  scheduled_on: "2026-11-20",
  scheduled: true,
});
await step("save_flight", {
  date: "2027-02-01",
  route: "MCP-DEN",
  cash: 5.6,
  points: 1000,
  program: "MCP Miles",
  memo: "MCP flight",
});
await step("save_trip", {
  name: "MCP Trip",
  destination: "Boston",
  starts_on: "2027-02-01",
  ends_on: "2027-02-03",
});
const trip = await key("trips", "name", "MCP Trip");
await step("save_trip_item", {
  trip_id: trip,
  kind: "activity",
  title: "MCP Activity",
  starts_on: "2027-02-02",
  cost: 10,
});
const item = await key("trip_items", "title", "MCP Activity");
await step("delete_rows", { table: "trip_items", ids: [item] });
await step(
  "delete_rows",
  { table: "trips", ids: [trip] },
  async () => !(await key("trips", "id", trip)),
);
await step("save_travel_credit", {
  issuer: "MCP Airline",
  name: "MCP Wallet",
  kind: "goodwill",
  amount: 20,
  memo: "MCP wallet",
});
const credit = await key("travel_credits", "name", "MCP Wallet");
await step("save_credit_use", {
  credit_id: credit,
  amount: 5,
  used_on: "2026-11-10",
  memo: "MCP use",
});
const use = await key("travel_credit_uses", "credit_id", credit);
await step("save_credit_use", { id: use, amount: 4, memo: "MCP use edited" });
await step("delete_rows", { table: "travel_credit_uses", ids: [use] });
await step(
  "delete_rows",
  { table: "travel_credits", ids: [credit] },
  async () => !(await key("travel_credits", "id", credit)),
);
await step("save_card_benefit", {
  card: "MCP Card",
  name: "MCP Benefit",
  amount: 10,
  period: "monthly",
  resets: "calendar",
});
const benefit = await key("card_credits", "name", "MCP Benefit");
await step("save_benefit_use", {
  credit_id: benefit,
  amount: 1,
  date: "2026-11-10",
});
const buse = await key("credit_uses", "credit_id", benefit);
await step("save_benefit_use", { id: buse, amount: 2, date: "2026-11-11" });
await step("save_expected", {
  purchase_id: purchase,
  amount: 1,
  due_on: "2026-11-30",
  memo: "MCP expected",
});
const follow = await key("followups", "purchase_id", purchase);
await step("save_expected", { id: follow, amount: 2 }, async () => {
  const f = (await db`select memo, closed, expected_cents from followups where id=${follow}`)[0];
  return f.memo === "MCP expected" && !f.closed && Number(f.expected_cents) === 200;
});
await step("add_transaction", {
  account: "MCP Account",
  amount: 1,
  memo: "MCP Receipt",
  date: "2026-11-11",
});
const receipt = await key("transactions", "memo", "MCP Receipt");
await step(
  "reconcile_receipt",
  { followup_id: follow, transaction_id: receipt },
  async () =>
    (await db`select refund_of from transactions where id=${receipt}`)[0].refund_of === purchase,
);
await step(
  "edit_transactions",
  { changes: [{ id: receipt, refund_of: null }] },
  async () => !(await db`select 1 from followup_receipt_links where followup_id=${follow}`).length,
);
await step(
  "save_expected",
  { id: follow, closed: true },
  async () => (await db`select closed from followups where id=${follow}`)[0].closed,
);
await step("add_transaction", {
  account: "MCP Account",
  amount: -1,
  memo: "MCP Disposable",
  date: "2026-11-10",
});
const disposable = await key("transactions", "memo", "MCP Disposable");
await step(
  "delete_rows",
  { table: "transactions", ids: [disposable] },
  async () => !(await key("transactions", "id", disposable)),
);
await db`insert into transactions(id,account_id,date,amount_cents,memo,description,source,source_id,manual_date,matched_at) values(${id(500)},${id(1)},'2026-11-10',-4200,'MCP merged','MCP MERGED','simplefin','mcp-merged-source','2026-11-09',now())`;
await step(
  "undo_match",
  { id: id(500) },
  async () =>
    (await db`select source from transactions where id=${id(500)}`)[0].source === "manual",
);
await db`insert into transactions(id,account_id,date,amount_cents,memo,source,source_id) values(${id(501)},${id(1)},'2026-11-10',-200,'MCP imported','csv','mcp-csv')`;
await db`insert into sync_match_reviews(id,account_id,source_id,date,amount_cents,description,candidate_ids) values(${id(502)},${id(1)},'mcp-bank','2026-11-10',-200,'MCP imported',${[id(501)]}),(${id(503)},${id(1)},'mcp-pending','2026-11-10',-200,'MCP pending',${[id(501)]})`;
await step("resolve_sync_match", { review_id: id(502), candidate_id: id(501) });
await db`update sync_match_reviews set pending=true where id=${id(503)}`;
await step("dismiss_pending_sync_match", { review_id: id(503) });
await step("sync_now", {}, null, true);
await step(
  "sync_now",
  { account: "No such account" },
  async (r) => JSON.stringify(r).includes("No single account matches"),
  true,
);
const pending =
  await db`select tool, summary from change_log where status='pending' and tool <> 'settle_person' and tool <> 'save_account'`;
results.push({ tool: "change log", case: "completed", passed: !pending.length });
if (pending.length) console.log("FAIL change log left pending", JSON.stringify(pending));
for (const t of listed.result.tools)
  if (!seen.has(t.name)) {
    results.push({ tool: t.name, case: "coverage", passed: false });
    console.log("FAIL missing valid case", t.name);
  }
// Read-only SQL must reject mutation, extra statements and still work after an error.
for (const sql of [
  "delete from transactions",
  "select 1) x; commit; delete from transactions; --",
  "select public.edit_record_now('people','00000000-0000-4000-8000-000000000001','{}','{}')",
]) {
  const r = await rpc("tools/call", { name: "query", arguments: { sql } });
  results.push({
    tool: "query",
    case: "write-blocked",
    passed: r.result?.isError === true,
  });
}
const afterError = await rpc("tools/call", {
  name: "query",
  arguments: { sql: "select count(*) as n from transactions" },
});
results.push({
  tool: "query",
  case: "works-after-error",
  passed: !!afterError.result && !afterError.result.isError,
});
await db.end();

fs.writeFileSync(
  `${process.env.TMPDIR ?? "/tmp"}/mcp-results.json`,
  JSON.stringify(results, null, 2),
);
console.log("Results", results.length, "failed", results.filter((r) => !r.passed).length);

process.exitCode = results.some((r) => !r.passed) ? 1 : 0;

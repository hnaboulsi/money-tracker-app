import { afterEach, expect, test, vi } from "vitest";
import { addDays, dayStart, today } from "../money";
import type { Db } from "../supabase";
import { runSync } from "./run";

// runSync end to end: a fake feed and a table-keyed in-memory Db covering the query chain it uses
type Row = Record<string, unknown>;
// refuse: stands in for a database guard trigger; a message makes that update fail like a raise exception (P0001)
function tablesDb(
  tables: Record<string, Row[]>,
  refuse?: (row: Row, values: Row) => string | undefined,
  failInsert?: (table: string) => boolean,
) {
  return {
    rpc: (name: string, args: Row) => ({
      abortSignal() {
        if (name === "mark_empty_sync_window") {
          const gaps = tables.sync_coverage_gaps,
            gap = gaps.find((g) => g.id === args.p_gap)!;
          const statement = {
            gap_through: args.p_through,
            backfill_before: args.p_through,
            last_attempt_at: args.p_attempted,
            needs_statement: true,
          };
          if (gap.gap_from === args.p_from) Object.assign(gap, statement);
          else {
            gaps.push({ ...gap, ...statement, id: args.p_statement, gap_from: args.p_from });
            const before = addDays(String(args.p_from), -1);
            Object.assign(gap, {
              gap_through: before,
              backfill_before: before,
              last_attempt_at: args.p_attempted,
            });
          }
        }
        if (name === "ledger_balances") {
          const tx = tables.transactions ?? [];
          return Promise.resolve({
            data: (args.p_accounts as string[]).map((id) => ({
              account_id: id,
              through: today(),
              ledger_cents: tx
                .filter((t) => t.account_id === id && !t.pending && !t.stale)
                .reduce((n, t) => n + Number(t.amount_cents), 0),
              pending_cents: tx
                .filter((t) => t.account_id === id && t.pending && !t.stale)
                .reduce((n, t) => n + Number(t.amount_cents), 0),
            })),
            error: null,
          });
        }
        return Promise.resolve({
          data:
            name === "begin_sync_attempt"
              ? [{ outcome: "running" }]
              : name === "reserve_simplefin_request"
                ? true
                : null,
          error: null,
        });
      },
      then: (ok: (r: unknown) => unknown) => Promise.resolve(ok({ data: null, error: null })),
    }),
    from(name: string) {
      const rows = (tables[name] ??= []);
      const filters: ((r: Row) => boolean)[] = [];
      let action = "select";
      let values: Row | Row[] = {};
      const q = {
        abortSignal: () => q,
        select: () => q,
        order: () => q,
        limit: () => q,
        range: () => q,
        maybeSingle: () => q,
        eq(k: string, v: unknown) {
          filters.push((r) => (k === "needs_statement" ? (r[k] ?? false) : r[k]) === v);
          return q;
        },
        is(k: string, v: unknown) {
          filters.push((r) => (r[k] ?? null) === v);
          return q;
        },
        in(k: string, v: unknown[]) {
          filters.push((r) => v.includes(r[k]));
          return q;
        },
        not(k: string) {
          filters.push((r) => r[k] != null);
          return q;
        },
        gte(k: string, v: string) {
          filters.push((r) => String(r[k]) >= v);
          return q;
        },
        update(v: Row) {
          action = "update";
          values = v;
          return q;
        },
        insert(v: Row | Row[]) {
          action = "insert";
          values = v;
          return q;
        },
        upsert(v: Row) {
          action = "upsert";
          values = v;
          return q;
        },
        then(resolve: (r: unknown) => unknown) {
          const matched = rows.filter((r) => filters.every((f) => f(r)));
          if (action === "insert" && failInsert?.(name))
            return Promise.resolve(
              resolve({ data: null, error: { message: "simulated insert failure" } }),
            );
          const refusal =
            action === "update" && refuse
              ? matched.map((r) => refuse(r, values as Row)).find(Boolean)
              : undefined;
          if (refusal)
            return Promise.resolve(
              resolve({ data: null, error: { message: refusal, code: "P0001" } }),
            );
          if (action === "update") matched.forEach((r) => Object.assign(r, values));
          if (action === "insert")
            for (const v of [values].flat())
              rows.push({
                id: `new${rows.length}`,
                created_at: "2026-01-01T00:00:00Z",
                stale: false,
                matched_at: null,
                ...v,
                ...(name === "sync_coverage_gaps"
                  ? {
                      resolved_at: v.resolved_at ?? null,
                      last_attempt_at: v.last_attempt_at ?? null,
                      needs_statement: v.needs_statement ?? false,
                    }
                  : {}),
              });
          if (action === "upsert")
            for (const v of [values].flat()) {
              const key = name === "sync_coverage" ? "account_id" : "id";
              const old =
                name === "investment_snapshots"
                  ? rows.find((r) => r.account_id === v.account_id && r.date === v.date)
                  : name === "sync_match_reviews"
                    ? rows.find((r) => r.account_id === v.account_id && r.source_id === v.source_id)
                    : rows.find((r) => r[key] === v[key]);
              if (old) Object.assign(old, v);
              else
                rows.push({
                  id: `new${rows.length}`,
                  created_at: "2026-01-01T00:00:00Z",
                  stale: false,
                  matched_at: null,
                  ...(name === "sync_match_reviews" ? { status: "open" } : {}),
                  ...v,
                });
            }
          return Promise.resolve(resolve({ data: matched.map((r) => ({ ...r })), error: null }));
        },
      };
      return q;
    },
  } as unknown as Db;
}
const now = Math.floor(Date.now() / 1000);
function feed(body: {
  errlist?: unknown;
  errors?: unknown;
  accounts: {
    id: string;
    balance?: string;
    "balance-date"?: number;
    transactions?: {
      id: string;
      amount: string;
      pending?: boolean;
      description?: string;
      extra?: { category?: unknown };
    }[];
  }[];
}) {
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        JSON.stringify({
          ...body,
          accounts: body.accounts.map((a) => ({
            name: a.id,
            ...a,
            transactions: (a.transactions ?? []).map((t) => ({ posted: now, ...t })),
          })),
        }),
      ),
  );
}
const pendingRow = (o: Row = {}): Row => ({
  id: "p",
  account_id: "A",
  source_id: "auth1",
  date: today(),
  amount_cents: -2000,
  source: "simplefin",
  matched_at: null,
  pending: true,
  stale: false,
  created_at: "2026-01-01T00:00:00Z",
  ...o,
});
const db = (txns: Row[]) =>
  tablesDb({
    accounts: [
      { id: "A", simplefin_id: "sfA", include_pending: true, kind: "checking" },
      { id: "B", simplefin_id: "sfB", include_pending: true, kind: "checking" },
    ],
    transactions: txns,
  });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("a bank transaction edited outside the sync window is not imported again", async () => {
  const oldDate = addDays(today(), -100);
  const txns = [pendingRow({ id: "edited", source_id: "same-id", date: oldDate, pending: false })];
  feed({
    accounts: [
      {
        id: "sfA",
        transactions: [
          { id: "same-id", amount: "-20.00", description: "Old purchase" },
          { id: "fresh", amount: "-5.00", description: "New purchase" },
        ],
      },
      {
        id: "sfB",
        transactions: [{ id: "same-id", amount: "-8.00", description: "Other account" }],
      },
    ],
  });
  const result = await runSync(db(txns), { trigger: "automatic" });
  expect(result).toMatchObject({ ok: false, inserted: 2 });
  expect(result.error).toContain("Review bank correction");
  expect(txns.filter((t) => t.account_id === "A" && t.source_id === "same-id")).toHaveLength(1);
  expect(txns.find((t) => t.id === "edited")).toMatchObject({
    date: oldDate,
    source_id: "same-id",
  });
  expect(txns).toContainEqual(expect.objectContaining({ account_id: "A", source_id: "fresh" }));
  expect(txns).toContainEqual(expect.objectContaining({ account_id: "B", source_id: "same-id" }));
});

test("old bank IDs are found across bounded batches and very long IDs", async () => {
  const oldDate = addDays(today(), -100);
  const longId = "x".repeat(2000);
  const txns = [
    ...Array.from({ length: 110 }, (_, i) =>
      pendingRow({ id: `old-${i}`, source_id: `bank-${i}`, date: oldDate, pending: false }),
    ),
    pendingRow({ id: "long", account_id: "B", source_id: longId, date: oldDate, pending: false }),
  ];
  feed({
    accounts: [
      {
        id: "sfA",
        transactions: [
          ...Array.from({ length: 110 }, (_, i) => ({ id: `bank-${i}`, amount: "-20.00" })),
          { id: "fresh", amount: "-5.00" },
        ],
      },
      { id: "sfB", transactions: [{ id: longId, amount: "-20.00" }] },
    ],
  });
  const result = await runSync(db(txns), { trigger: "automatic" });
  expect(result).toMatchObject({ ok: false, inserted: 1 });
  expect(result.error).toContain("Review bank correction");
  expect(txns).toHaveLength(112);
  expect(txns.find((t) => t.id === "long")).toMatchObject({ date: oldDate, source_id: longId });
});

test("an old pending bank ID with filter punctuation posts without a duplicate", async () => {
  const sourceId = 'bank,"quoted"\\id';
  const txns = [pendingRow({ id: "edited", source_id: sourceId, date: addDays(today(), -100) })];
  feed({
    accounts: [
      { id: "sfA", transactions: [{ id: sourceId, amount: "-24.00", description: "Posted" }] },
    ],
  });
  const result = await runSync(db(txns), { trigger: "automatic" });
  expect(result).toMatchObject({ inserted: 0, merged: 1 });
  expect(txns).toHaveLength(1);
  expect(txns[0]).toMatchObject({
    id: "edited",
    pending: false,
    amount_cents: -2400,
    source_id: sourceId,
  });
});

test("a pending charge that posts at a different amount takes the posted amount", async () => {
  const txns = [pendingRow()];
  feed({ accounts: [{ id: "sfA", transactions: [{ id: "auth1", amount: "-24.00" }] }] });
  await runSync(db(txns), { trigger: "automatic" });
  expect(txns[0]).toMatchObject({ pending: false, stale: false, amount_cents: -2400 });
  expect(txns).toHaveLength(1);
});
test("an errored feed or a missing account never marks pending rows stale", async () => {
  const txns = [pendingRow(), pendingRow({ id: "q", account_id: "B", source_id: "authB" })];
  feed({ errors: ["Bank B is down"], accounts: [{ id: "sfA", transactions: [] }] });
  await runSync(db(txns), { trigger: "automatic" });
  expect(txns.map((t) => t.stale)).toEqual([false, false]);
  feed({ accounts: [{ id: "sfA", transactions: [] }] }); // complete for A only
  await runSync(db(txns), { trigger: "automatic" });
  expect(txns.map((t) => t.stale)).toEqual([true, false]);
});
test("structured account errors keep the response partial and visible", async () => {
  const txns = [pendingRow()];
  feed({
    errlist: [
      {
        code: "act.missingdata",
        msg: "Some transactions could not be retrieved",
        account_id: "sfA",
      },
    ],
    accounts: [{ id: "sfA", transactions: [] }],
  });
  const runs: Row[] = [];
  const tables = {
    accounts: [
      {
        id: "A",
        name: "A",
        simplefin_id: "sfA",
        sync_start: null,
        include_pending: true,
        flip_balance: false,
        kind: "checking",
      },
    ],
    transactions: txns,
    sync_runs: runs,
    sync_coverage: [],
    sync_coverage_gaps: [],
  };
  const result = await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(txns[0].stale).toBe(false);
  expect(result.ok).toBe(false);
  expect(result.error).toContain("Some transactions could not be retrieved");
  expect(tables.sync_coverage_gaps).toHaveLength(1);
});
test("a stale pending row that comes back is unstaled and stays pending", async () => {
  const txns = [pendingRow({ stale: true })];
  feed({
    accounts: [{ id: "sfA", transactions: [{ id: "auth1", amount: "-20.00", pending: true }] }],
  });
  await runSync(db(txns), { trigger: "automatic" });
  expect(txns[0]).toMatchObject({ stale: false, pending: true, amount_cents: -2000 });
});

test("ignores provider categories and preserves the owner's category", async () => {
  const txns = [pendingRow({ category: "Owner choice" })];
  feed({
    accounts: [
      {
        id: "sfA",
        transactions: [
          {
            id: "new-bank",
            amount: "-31.00",
            description: "Shop",
            extra: { category: "  Food  " },
          },
          {
            id: "bad-bank",
            amount: "-32.00",
            description: "Shop",
            extra: { category: { name: "Food" } },
          },
          { id: "auth1", amount: "-25.00", extra: { category: "New bank category" } },
        ],
      },
    ],
  });
  await runSync(db(txns), { trigger: "automatic" });
  expect(txns.find((t) => t.source_id === "new-bank")).not.toHaveProperty("bank_category");
  expect(txns.find((t) => t.source_id === "bad-bank")).not.toHaveProperty("bank_category");
  expect(txns[0]).toMatchObject({ category: "Owner choice", pending: false });
  await runSync(db(txns), { trigger: "automatic" });
  expect(txns).toHaveLength(3);
});

test("a protected manual entry never stops the sync: a pending match waits, a refused posted match keeps the owner's date", async () => {
  const manual = (o: Row): Row => ({
    account_id: "A",
    source_id: null,
    date: today(),
    source: "manual",
    matched_at: null,
    pending: false,
    stale: false,
    created_at: "2026-01-01T00:00:00Z",
    ...o,
  });
  const txns = [
    manual({ id: "split", amount_cents: -6000, memo: "STORE" }),
    manual({ id: "linked", amount_cents: -7000, memo: "LINKED" }),
  ];
  const guard = (r: Row, v: Row) =>
    r.id === "split" && v.pending
      ? "Remove the category split before making this transaction non-spending"
      : r.id === "linked" && "date" in v
        ? "Unlink the payment record before changing its posted transaction"
        : undefined;
  feed({
    accounts: [
      {
        id: "sfA",
        transactions: [
          { id: "auth-split", amount: "-60.00", pending: true, description: "STORE" },
          { id: "posted-linked", amount: "-70.00", description: "LINKED" },
          { id: "other", amount: "-5.00", description: "OTHER" },
        ],
      },
    ],
  });
  const runs: Row[] = [];
  const result = await runSync(
    tablesDb(
      {
        accounts: [{ id: "A", simplefin_id: "sfA", include_pending: true, kind: "credit" }],
        transactions: txns,
        sync_runs: runs,
      },
      guard,
    ),
    { trigger: "automatic" },
  );
  expect(txns.find((t) => t.id === "split")).toMatchObject({
    source: "manual",
    source_id: null,
    pending: false,
  });
  expect(txns.find((t) => t.id === "linked")).toMatchObject({
    source: "simplefin",
    source_id: "posted-linked",
    date: today(),
    description: "LINKED",
  });
  expect(txns.filter((t) => t.source_id === "other")).toHaveLength(1);
  expect(result).toMatchObject({ ok: false, inserted: 1, merged: 1 });
  expect(result.error).toContain('Kept your date on "LINKED"');
  expect(runs[0].error).toContain('Kept your date on "LINKED"');
});

test("uses explicit bounds below SimpleFIN's 90-day limit", async () => {
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  const urls: URL[] = [];
  vi.stubGlobal("fetch", async (input: URL) => {
    urls.push(new URL(input));
    return new Response(
      JSON.stringify({ errlist: [], accounts: [{ id: "sfA", transactions: [] }] }),
    );
  });
  await runSync(
    tablesDb({
      accounts: [
        {
          id: "A",
          name: "A",
          simplefin_id: "sfA",
          sync_start: null,
          include_pending: false,
          flip_balance: false,
          kind: "checking",
        },
      ],
      transactions: [],
      sync_runs: [],
    }),
    { trigger: "automatic" },
  );
  expect(urls).toHaveLength(1);
  const from = Number(urls[0].searchParams.get("start-date"));
  const through = Number(urls[0].searchParams.get("end-date"));
  expect(from).toBe(dayStart(addDays(today(), -43))); // Pacific midnight 43 calendar days back
  expect(through - from).toBeLessThan(45 * 86400);
  expect(urls[0].searchParams.has("account")).toBe(false);
});

test("backfills an older requested range one bounded account request at a time", async () => {
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  const historic = addDays(today(), -65);
  const earlier = addDays(today(), -100);
  const urls: URL[] = [];
  vi.stubGlobal("fetch", async (input: URL) => {
    const url = new URL(input);
    urls.push(url);
    const account = url.searchParams.get("account");
    const transactions = account
      ? [
          {
            id: urls.length === 2 ? "history-id" : "earlier-id",
            posted: dayStart(urls.length === 2 ? historic : earlier),
            amount: "-12.34",
            description: "Old shop",
          },
        ]
      : [];
    return new Response(
      JSON.stringify({ errlist: [], accounts: [{ id: "sfA", name: "A", transactions }] }),
    );
  });
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "A",
        simplefin_id: "sfA",
        sync_start: addDays(today(), -300),
        include_pending: false,
        flip_balance: false,
        kind: "checking",
      },
    ],
    transactions: [],
    deleted_sources: [],
    sync_runs: [],
    sync_coverage: [],
    sync_coverage_gaps: [],
    investment_snapshots: [],
    holdings: [],
  };
  const result = await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(urls).toHaveLength(2);
  expect(urls[1].searchParams.get("account")).toBe("sfA");
  expect(
    Number(urls[1].searchParams.get("end-date")) - Number(urls[1].searchParams.get("start-date")),
  ).toBeLessThanOrEqual(45 * 86400);
  expect(tables.transactions).toContainEqual(
    expect.objectContaining({ source_id: "history-id", amount_cents: -1234 }),
  );
  expect(tables.sync_coverage_gaps).toHaveLength(1);
  expect(tables.sync_coverage_gaps[0]).toMatchObject({ resolved_at: null });
  expect(
    String(tables.sync_coverage_gaps[0].backfill_before) <
      String(tables.sync_coverage_gaps[0].gap_through),
  ).toBe(true);
  const firstCursor = String(tables.sync_coverage_gaps[0].backfill_before);
  const firstCoverageFrom = String(tables.sync_coverage[0].coverage_from);
  const firstCoverageThrough = String(tables.sync_coverage[0].coverage_through);
  expect(tables.sync_coverage[0].oldest_returned).toBe(historic);
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(urls).toHaveLength(4);
  expect(urls[3].searchParams.get("account")).toBe("sfA");
  expect(
    Number(urls[3].searchParams.get("end-date")) - Number(urls[3].searchParams.get("start-date")),
  ).toBeLessThanOrEqual(45 * 86400);
  expect(String(tables.sync_coverage_gaps[0].backfill_before) < firstCursor).toBe(true);
  expect(tables.sync_coverage_gaps[0].resolved_at).toBeNull();
  expect(String(tables.sync_coverage[0].coverage_from) < firstCoverageFrom).toBe(true);
  expect(tables.sync_coverage[0].coverage_through).toBe(firstCoverageThrough);
  expect(tables.sync_coverage[0].oldest_returned).toBe(earlier);
  expect(result).toMatchObject({ ok: true, error: null, history_pending: 1 });
  expect(tables.sync_runs[0]).toMatchObject({ ok: true, error: null });
});

test("a failed history transaction insert leaves the range unadvanced and retry retrieves it", async () => {
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  const historic = addDays(today(), -65);
  const requested: string[] = [];
  vi.stubGlobal("fetch", async (input: URL) => {
    const url = new URL(input);
    if (url.searchParams.has("account")) requested.push(url.searchParams.get("start-date")!);
    const transactions = url.searchParams.has("account")
      ? [
          {
            id: "old",
            posted: Date.parse(`${historic}T12:00:00Z`) / 1000,
            amount: "-12.34",
            description: "Shop",
          },
        ]
      : [];
    return new Response(JSON.stringify({ accounts: [{ id: "sfA", transactions }] }));
  });
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "A",
        simplefin_id: "sfA",
        sync_start: addDays(today(), -200),
        include_pending: false,
        kind: "checking",
      },
    ],
    transactions: [],
    sync_coverage: [],
    sync_coverage_gaps: [],
  };
  await expect(
    runSync(
      tablesDb(tables, undefined, (table) => table === "transactions"),
      { trigger: "automatic" },
    ),
  ).rejects.toThrow("simulated insert failure");
  expect(tables.sync_coverage).toEqual([]);
  expect(tables.sync_coverage_gaps).toEqual([]);
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(requested[1]).toBe(requested[0]);
  expect(tables.transactions).toContainEqual(expect.objectContaining({ source_id: "old" }));
  expect(tables.sync_coverage_gaps).toHaveLength(1);
});

test("CSV overlaps stay out of the ledger and remain in the review queue across syncs", async () => {
  const csv = pendingRow({
    id: "statement",
    source: "csv",
    source_id: "ref:one",
    pending: false,
    amount_cents: -1200,
    memo: "Statement",
  });
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "A",
        simplefin_id: "sfA",
        sync_start: null,
        include_pending: false,
        kind: "checking",
      },
    ],
    transactions: [csv],
  };
  feed({
    accounts: [
      {
        id: "sfA",
        transactions: [{ id: "bank", amount: "-12.00", description: "Different text" }],
      },
    ],
  });
  await runSync(tablesDb(tables), { trigger: "automatic" });
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(tables.transactions).toHaveLength(1);
  expect(tables.sync_match_reviews).toHaveLength(1);
  expect(tables.sync_match_reviews[0]).toMatchObject({
    source_id: "bank",
    status: "open",
    candidate_ids: ["statement"],
  });
});

test("a dismissed pending overlap reappears if the bank sends it again", async () => {
  const csv = pendingRow({
    id: "statement",
    source: "csv",
    source_id: "ref:one",
    pending: false,
    amount_cents: -1200,
  });
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "A",
        simplefin_id: "sfA",
        sync_start: null,
        include_pending: true,
        kind: "checking",
      },
    ],
    transactions: [csv],
    sync_match_reviews: [
      {
        id: "review",
        account_id: "A",
        source_id: "bank",
        status: "dismissed",
        candidate_ids: ["statement"],
        pending: true,
      },
    ],
  };
  feed({
    accounts: [
      {
        id: "sfA",
        transactions: [{ id: "bank", amount: "-12.00", description: "Shop", pending: true }],
      },
    ],
  });
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(tables.sync_match_reviews[0]).toMatchObject({ status: "open", pending: true });
  expect(tables.transactions).toHaveLength(1);
});

test("overlapping old gaps do not hide newly missed dates", async () => {
  const old = {
    id: "gap",
    account_id: "A",
    gap_from: addDays(today(), -30),
    gap_through: addDays(today(), -10),
    backfill_before: addDays(today(), -10),
    reason: "old",
    created_at: "2026-01-01T00:00:00Z",
    resolved_at: null,
    last_attempt_at: null,
  };
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "A",
        simplefin_id: "sfA",
        sync_start: null,
        include_pending: false,
        kind: "checking",
      },
    ],
    transactions: [],
    sync_coverage_gaps: [old],
  };
  feed({ errors: ["Incomplete feed"], accounts: [{ id: "sfA", transactions: [] }] });
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(tables.sync_coverage_gaps.map((g) => [g.gap_from, g.gap_through])).toEqual(
    expect.arrayContaining([
      [addDays(today(), -43), addDays(today(), -31)],
      [addDays(today(), -9), today()],
    ]),
  );
});

function withLease(base: Db) {
  let active: string | null = null;
  const calls: string[] = [];
  const leased = Object.assign(Object.create(base), {
    rpc(name: string, args: { p_token: string }) {
      calls.push(name);
      let error: { message: string } | null = null;
      const outcome = active ? "busy" : "running";
      if (name === "begin_sync_attempt" && !active) active = args.p_token;
      if (name === "assert_sync_lease" && active !== args.p_token)
        error = { message: "Sync lease expired" };
      if (name === "finish_sync_attempt" && active === args.p_token) active = null;
      const result = {
        data:
          name === "begin_sync_attempt"
            ? [{ outcome }]
            : name === "reserve_simplefin_request"
              ? true
              : null,
        error,
      };
      return {
        abortSignal: () => Promise.resolve(result),
        then: (resolve: (r: unknown) => unknown) => Promise.resolve(resolve(result)),
      };
    },
  }) as Db;
  return { leased, calls };
}
test("overlapping sync callers share one lease and a failed fetch releases it", async () => {
  const { leased, calls } = withLease(db([]));
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  let fail!: (e: Error) => void;
  vi.stubGlobal(
    "fetch",
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  const first = runSync(leased, { trigger: "automatic" });
  // Wait until the first caller owns the lease and has started fetching.
  await vi.waitFor(() => expect(fail).toBeTypeOf("function"));
  await expect(runSync(leased, { trigger: "manual" })).rejects.toThrow("A sync is already running");
  fail(new Error("Bank unavailable"));
  await expect(first).rejects.toThrow("Bank unavailable");
  expect(calls.filter((c) => c === "finish_sync_attempt")).toHaveLength(1);
  feed({ accounts: [] });
  await runSync(leased, { trigger: "automatic" });
  expect(calls.filter((c) => c === "finish_sync_attempt")).toHaveLength(2);
});
test("the overall timeout aborts fetching and releases the lease without applying rows", async () => {
  const controller = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  const txns: Row[] = [];
  const { leased, calls } = withLease(db(txns));
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  let started = false;
  vi.stubGlobal(
    "fetch",
    (_url: unknown, opts: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        started = true;
        opts.signal.addEventListener("abort", () => reject(opts.signal.reason));
      }),
  );
  const request = runSync(leased, { trigger: "automatic" });
  await vi.waitFor(() => expect(started).toBe(true));
  controller.abort(new Error("Sync deadline"));
  await expect(request).rejects.toThrow("Bank sync exceeded its time limit");
  expect(timeout).toHaveBeenCalledWith(240000);
  expect(calls).toContain("finish_sync_attempt");
  expect(txns).toEqual([]);
  timeout.mockRestore();
});

test("queued history stays informational when the backfill request budget is exhausted", async () => {
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "A",
        simplefin_id: "sfA",
        sync_start: addDays(today(), -75),
        include_pending: false,
        kind: "checking",
      },
    ],
    transactions: [],
    sync_runs: [],
    sync_coverage_gaps: [],
  };
  feed({
    accounts: [
      { id: "sfA", transactions: [{ id: "current", amount: "-8.00", description: "Shop" }] },
    ],
  });
  const base = tablesDb(tables);
  const rpc = base.rpc.bind(base);
  const limited = Object.assign(Object.create(base), {
    rpc(name: Parameters<Db["rpc"]>[0], args: { p_backfill?: boolean }) {
      if (name === "reserve_simplefin_request" && args.p_backfill)
        return { abortSignal: () => Promise.resolve({ data: false, error: null }) };
      return rpc(name, args as never);
    },
  }) as Db;
  const result = await runSync(limited, { trigger: "automatic" });
  expect(result).toMatchObject({ ok: true, error: null, inserted: 1, history_pending: 1 });
  expect(tables.sync_runs[0]).toMatchObject({ ok: true, error: null });
  expect(tables.sync_coverage_gaps[0].resolved_at).toBeNull();
  expect(tables.transactions[0].source_id).toBe("current");
});

test("a real backfill provider error still needs attention", async () => {
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  vi.stubGlobal(
    "fetch",
    async (input: URL) =>
      new Response(
        JSON.stringify({
          accounts: [{ id: "sfA", name: "A", transactions: [] }],
          ...(new URL(input).searchParams.has("account")
            ? { errors: ["History unavailable from bank"] }
            : {}),
        }),
      ),
  );
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "A",
        simplefin_id: "sfA",
        sync_start: addDays(today(), -75),
        include_pending: false,
        kind: "checking",
      },
    ],
    transactions: [],
    sync_runs: [],
  };
  const result = await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(result.ok).toBe(false);
  expect(result.error).toContain("History unavailable from bank");
  expect(result.history_pending).toBe(1);
  expect(tables.sync_coverage_gaps[0].resolved_at).toBeNull();
});

test("day windows start at Pacific midnight, including on daylight-saving days", () => {
  expect(dayStart("2026-11-01")).toBe(Date.parse("2026-11-01T07:00:00Z") / 1000); // still PDT at midnight
  expect(dayStart("2026-11-02")).toBe(Date.parse("2026-11-02T08:00:00Z") / 1000);
  expect(dayStart("2026-03-08")).toBe(Date.parse("2026-03-08T08:00:00Z") / 1000); // still PST at midnight
  expect(dayStart("2026-03-09")).toBe(Date.parse("2026-03-09T07:00:00Z") / 1000);
});

test("a new reported bank snapshot explicitly replaces an estimate's provenance", async () => {
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "A",
        simplefin_id: "sfA",
        sync_start: null,
        include_pending: false,
        flip_balance: true,
        kind: "credit",
      },
    ],
    transactions: [],
    investment_snapshots: [
      { account_id: "A", date: today(), value_cents: 100, estimated: true, source: "estimate" },
    ],
  };
  feed({ accounts: [{ id: "sfA", balance: "12.34", transactions: [] }] });
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(tables.investment_snapshots).toHaveLength(1);
  expect(tables.investment_snapshots[0]).toMatchObject({
    value_cents: -1234,
    source: "simplefin",
    estimated: false,
  });
});

test.each([
  ["debt", true, -375, -375, null],
  ["credit", true, 375, 375, null],
  ["different magnitude", true, -400, 375, 775],
  ["unflipped account", false, -375, 375, 750],
] as const)(
  "sync preserves the correct reported balance and drift for %s",
  async (_, flip, ledger, expected, drift) => {
    const priorDate = addDays(today(), -1);
    const tables: Record<string, Row[]> = {
      accounts: [
        {
          id: "A",
          name: "A",
          simplefin_id: "sfA",
          sync_start: null,
          include_pending: false,
          flip_balance: flip,
          kind: "credit",
        },
      ],
      transactions: [pendingRow({ pending: false, amount_cents: ledger })],
      investment_snapshots: [
        { account_id: "A", date: priorDate, value_cents: 375, source: "simplefin" },
      ],
    };
    feed({
      accounts: [
        { id: "sfA", balance: flip ? "-3.75" : "3.75", "balance-date": dayStart(today()) + 43200 },
      ],
    });
    await runSync(tablesDb(tables), { trigger: "automatic" });
    expect(tables.accounts[0].balance_cents).toBe(expected);
    expect(tables.investment_snapshots).toMatchObject([
      { date: priorDate, value_cents: 375 },
      { date: today(), value_cents: expected },
    ]);
    expect(tables.sync_runs[0].balance_drift).toEqual(
      drift === null ? null : [expect.objectContaining({ difference_cents: drift })],
    );
  },
);

test("stale bank readings keep their actual balance date rather than becoming a new reported balance today", async () => {
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "A",
        simplefin_id: "sfA",
        sync_start: null,
        include_pending: false,
        kind: "checking",
      },
    ],
    transactions: [],
    investment_snapshots: [],
  };
  const older = addDays(today(), -3);
  feed({
    accounts: [
      { id: "sfA", balance: "10.00", "balance-date": dayStart(older) + 43200, transactions: [] },
    ],
  });
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(tables.investment_snapshots).toHaveLength(1);
  expect(tables.investment_snapshots[0]).toMatchObject({
    date: older,
    value_cents: 1000,
    estimated: false,
  });
});

test("a single-account sync uses the same engine and provider account filter without touching other accounts", async () => {
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "First bank",
        simplefin_id: "sfA",
        kind: "checking",
        include_pending: false,
        sync_start: null,
      },
      {
        id: "B",
        name: "Second bank",
        simplefin_id: "sfB",
        kind: "checking",
        include_pending: false,
        sync_start: null,
      },
    ],
    transactions: [],
  };
  const urls: URL[] = [];
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  vi.stubGlobal("fetch", async (url: URL) => {
    urls.push(new URL(url));
    return new Response(
      JSON.stringify({
        accounts: [
          {
            id: "sfA",
            name: "First bank",
            transactions: [{ id: "one", posted: now, amount: "-1.00" }],
          },
          {
            id: "sfB",
            name: "Second bank",
            transactions: [{ id: "two", posted: now, amount: "-2.00" }],
          },
        ],
      }),
    );
  });
  const result = await runSync(tablesDb(tables), { trigger: "automatic", accountId: "A" });
  expect(urls[0].searchParams.get("account")).toBe("sfA");
  expect(tables.transactions).toHaveLength(1);
  expect(tables.transactions[0].account_id).toBe("A");
  expect(result.accounts).toEqual([
    expect.objectContaining({ account_id: "A", ok: true, inserted: 1 }),
  ]);
});
test("one account's balance write failure does not prevent another account from syncing", async () => {
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "First bank",
        simplefin_id: "sfA",
        kind: "checking",
        include_pending: false,
        sync_start: null,
      },
      {
        id: "B",
        name: "Second bank",
        simplefin_id: "sfB",
        kind: "checking",
        include_pending: false,
        sync_start: null,
      },
    ],
    transactions: [],
  };
  feed({
    accounts: [
      { id: "sfA", balance: "10.00", transactions: [{ id: "one", amount: "-1.00" }] },
      { id: "sfB", balance: "20.00", transactions: [{ id: "two", amount: "-2.00" }] },
    ],
  });
  const result = await runSync(
    tablesDb(tables, (r, v) =>
      r.id === "A" && "balance_cents" in v ? "Bank write failed" : undefined,
    ),
    { trigger: "automatic" },
  );
  expect(result.accounts).toEqual([
    expect.objectContaining({ name: "First bank", ok: false, error: "Bank write failed" }),
    expect.objectContaining({ name: "Second bank", ok: true, inserted: 1 }),
  ]);
  expect(tables.transactions).toEqual([expect.objectContaining({ account_id: "B" })]);
  expect(tables.sync_coverage.map((r) => r.account_id)).toEqual(["B"]);
});

const recommendation =
  "Requested date range exceeds recommended range of 45 days. In the future, this may be capped.";
test("advisory backfill imports data, advances the original cursor, and never duplicates overlapping IDs", async () => {
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        name: "A",
        simplefin_id: "sfA",
        sync_start: addDays(today(), -150),
        include_pending: false,
      },
    ],
    transactions: [],
    sync_coverage_gaps: [],
  };
  vi.stubGlobal("fetch", async (input: URL) => {
    const u = new URL(input),
      from = Number(u.searchParams.get("start-date")),
      through = Number(u.searchParams.get("end-date"));
    expect(through - from).toBeLessThan(45 * 86400);
    const history = u.searchParams.has("account")
      ? [{ id: `old-${from}`, posted: from + 3600, amount: "-2.00" }]
      : [];
    return new Response(
      JSON.stringify({
        errors: [recommendation],
        accounts: [
          {
            id: "sfA",
            balance: "12.34",
            transactions: [
              { id: "same", posted: dayStart(addDays(today(), -10)), amount: "-1.23" },
              ...history,
            ],
          },
        ],
      }),
    );
  });
  const first = await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(first.ok).toBe(true);
  expect(first.error).toBeNull();
  expect(first.warnings).toEqual([recommendation]);
  const gap = tables.sync_coverage_gaps[0],
    cursor = gap.backfill_before;
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(tables.sync_coverage_gaps[0].id).toBe(gap.id);
  expect(String(gap.backfill_before) < String(cursor)).toBe(true);
  expect(tables.transactions.filter((t) => t.source_id === "same")).toHaveLength(1);
});

test("HTTP-failed history attempts rotate without advancing or resetting the original gap", async () => {
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  const accounts = ["A", "B"].map((id) => ({
    id,
    name: id,
    simplefin_id: "sf" + id,
    include_pending: false,
  }));
  const gaps = accounts.map((a) => ({
    id: "gap" + a.id,
    account_id: a.id,
    gap_from: addDays(today(), -120),
    gap_through: addDays(today(), -60),
    backfill_before: addDays(today(), -60),
    reason: "history",
    created_at: "2026-01-01",
    last_attempt_at: null,
    resolved_at: null,
  }));
  const tables: Record<string, Row[]> = { accounts, sync_coverage_gaps: gaps },
    attempts: string[] = [];
  vi.stubGlobal("fetch", async (input: URL) => {
    const account = new URL(input).searchParams.get("account");
    if (account) {
      attempts.push(account);
      return new Response("Synthetic outage", { status: 503 });
    }
    return new Response(
      JSON.stringify({ accounts: accounts.map((a) => ({ id: a.simplefin_id, transactions: [] })) }),
    );
  });
  const cursor = gaps[0].backfill_before;
  const first = await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(first.ok).toBe(false);
  expect(first.error?.match(/SimpleFIN 503/g)).toHaveLength(1);
  expect(gaps[0].backfill_before).toBe(cursor);
  expect(gaps[0].last_attempt_at).not.toBeNull();
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(attempts).toEqual(["sfA", "sfB"]);
  expect(gaps.map((g) => g.id)).toEqual(["gapA", "gapB"]);
});
test("an advisory does not turn a missing account into a successful retrieval", async () => {
  feed({ errors: [recommendation], accounts: [] });
  const tables: Record<string, Row[]> = {
    accounts: [{ id: "A", name: "A", simplefin_id: "sfA", include_pending: false }],
  };
  const result = await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(result.ok).toBe(false);
  expect(result.error).toContain("did not return");
  expect(tables.sync_coverage[0].coverage_from).toBeNull();
});

test("a gap overlapping recent verified history requests only the unchecked prefix plus overlap", async () => {
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  const urls: URL[] = [];
  vi.stubGlobal("fetch", async (input: URL) => {
    const url = new URL(input);
    urls.push(url);
    return new Response(
      JSON.stringify({
        accounts: [
          {
            id: "sfA",
            transactions: url.searchParams.has("account")
              ? [{ id: "old", posted: dayStart(addDays(today(), -45)), amount: "-1.00" }]
              : [],
          },
        ],
      }),
    );
  });
  const tables: Record<string, Row[]> = {
    accounts: [{ id: "A", name: "A", simplefin_id: "sfA", include_pending: false }],
    sync_coverage_gaps: [
      {
        id: "original",
        account_id: "A",
        gap_from: addDays(today(), -45),
        gap_through: addDays(today(), -1),
        backfill_before: addDays(today(), -1),
        reason: "old recommendation",
        created_at: "2026-01-01",
        resolved_at: null,
      },
    ],
  };
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(urls).toHaveLength(2);
  expect(Number(urls[1].searchParams.get("start-date"))).toBe(dayStart(addDays(today(), -45)));
  expect(
    Number(urls[1].searchParams.get("end-date")) - Number(urls[1].searchParams.get("start-date")),
  ).toBeLessThan(8 * 86400);
  expect(tables.sync_coverage_gaps[0].id).toBe("original");
  expect(tables.sync_coverage_gaps[0].resolved_at).not.toBeNull();
});

test("a posted bank correction updates evidence once and leaves a manual change alone", async () => {
  const date = today();
  const txns = [
    pendingRow({
      id: "bank",
      pending: false,
      description: "Shop",
      note: "Keep this",
      bank_observed: { date, amount_cents: -2000, description: "Shop" },
    }),
  ];
  feed({
    accounts: [
      { id: "sfA", transactions: [{ id: "auth1", amount: "-21.00", description: "Shop" }] },
      { id: "sfB" },
    ],
  });
  expect(await runSync(db(txns), { trigger: "automatic" })).toMatchObject({
    ok: true,
    inserted: 0,
    merged: 1,
  });
  expect(txns[0]).toMatchObject({
    amount_cents: -2100,
    note: "Keep this",
    bank_observed: { amount_cents: -2100 },
  });
  expect(await runSync(db(txns), { trigger: "automatic" })).toMatchObject({
    ok: true,
    inserted: 0,
    merged: 0,
  });
  txns[0].amount_cents = -2050;
  feed({
    accounts: [
      { id: "sfA", transactions: [{ id: "auth1", amount: "-22.00", description: "Shop" }] },
      { id: "sfB" },
    ],
  });
  expect(await runSync(db(txns), { trigger: "automatic" })).toMatchObject({
    ok: false,
    merged: 0,
    error: expect.stringContaining("Review bank correction"),
  });
  expect(txns[0].amount_cents).toBe(-2050);
});

test("full sync reports the returned account IDs and keeps an empty older range unverified", async () => {
  const day = addDays(today(), -55);
  const tables: Record<string, Row[]> = {
    accounts: [
      { id: "A", name: "Known", simplefin_id: "sfA" },
      { id: "B", name: "Missing", simplefin_id: "sfB" },
    ],
    sync_coverage_gaps: [
      {
        id: "gap",
        account_id: "A",
        gap_from: day,
        gap_through: day,
        backfill_before: day,
        reason: "old history",
        resolved_at: null,
      },
    ],
  };
  feed({ accounts: [{ id: "sfA" }, { id: "sfNew" }] });
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(tables.sync_runs[0]).toMatchObject({
    full_feed_ids: ["sfA", "sfNew"],
    feed_accounts: expect.arrayContaining([
      { id: "sfNew", name: "sfNew", scope: "all", org: "", warnings: [] },
    ]),
  });
  expect(tables.sync_coverage_gaps[0]).toMatchObject({
    resolved_at: null,
    backfill_before: day,
    needs_statement: true,
  });
  expect(tables.sync_coverage[0].backfill_error).toContain("Compare with your statement");
});

test("an empty history window does not block an older window with transactions", async () => {
  const through = addDays(today(), -55),
    oldest = addDays(today(), -115);
  const tables: Record<string, Row[]> = {
    accounts: [{ id: "A", name: "Known", simplefin_id: "sfA" }],
    sync_coverage_gaps: [
      {
        id: "gap",
        account_id: "A",
        gap_from: oldest,
        gap_through: through,
        backfill_before: through,
        reason: "old history",
        resolved_at: null,
      },
    ],
  };
  feed({ accounts: [{ id: "sfA" }] });
  const client = tablesDb(tables);
  await runSync(client, { trigger: "automatic" });
  expect(tables.sync_coverage_gaps).toContainEqual(
    expect.objectContaining({
      account_id: "A",
      gap_from: addDays(through, -38),
      gap_through: through,
      needs_statement: true,
      resolved_at: null,
    }),
  );
  vi.stubGlobal(
    "fetch",
    async (input: URL) =>
      new Response(
        JSON.stringify({
          accounts: [
            {
              id: "sfA",
              transactions: new URL(input).searchParams.has("account")
                ? [{ id: "older", posted: dayStart(oldest), amount: "-3.00" }]
                : [],
            },
          ],
        }),
      ),
  );
  await runSync(client, { trigger: "automatic" });
  expect(tables.transactions).toContainEqual(expect.objectContaining({ source_id: "older" }));
  expect(tables.sync_coverage_gaps[0].resolved_at).not.toBeNull();
  expect(tables.sync_coverage_gaps[1].resolved_at).toBeNull();
});

test("one bank needing re-login does not stop the other banks importing", async () => {
  const txns: Row[] = [pendingRow({ id: "pa" })];
  feed({
    errors: ["Connection to First Bank may need attention"],
    accounts: [
      { id: "sfA", transactions: [{ id: "a1", amount: "-5.00", description: "Coffee" }] },
      { id: "sfB", transactions: [{ id: "b1", amount: "-7.00", description: "Lunch" }] },
    ],
  });
  const result = await runSync(db(txns), { trigger: "automatic" });
  expect(result.inserted).toBe(2);
  expect(result.recent_ok).toBe(false);
  expect(result.error).toContain("First Bank");
  expect(txns.find((t) => t.id === "pa")!.stale).toBe(false);
});

test("an error naming one bank blocks only that bank", async () => {
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin");
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        JSON.stringify({
          errors: ["Connection to First Bank may need attention"],
          accounts: [
            {
              id: "sfA",
              name: "A",
              org: { name: "First Bank" },
              transactions: [{ id: "a1", posted: now, amount: "-5.00" }],
            },
            {
              id: "sfB",
              name: "B",
              org: { name: "Harbor Credit Union" },
              transactions: [{ id: "b1", posted: now, amount: "-7.00" }],
            },
          ],
        }),
      ),
  );
  const txns: Row[] = [];
  const result = await runSync(db(txns), { trigger: "automatic" });
  expect(txns.map((t) => t.source_id)).toEqual(["b1"]);
  expect(result.accounts.find((a) => a.account_id === "A")).toMatchObject({ ok: false });
  expect(result.accounts.find((a) => a.account_id === "B")).toMatchObject({
    ok: true,
    recent_ok: true,
  });
});

test("a pending charge with an IOU that posts under a new ID at a new amount is held for review, not retired", async () => {
  const tables: Record<string, Row[]> = {
    accounts: [{ id: "A", simplefin_id: "sfA", include_pending: true, kind: "credit" }],
    transactions: [pendingRow({ id: "dinner", amount_cents: -12000, description: "Bistro" })],
    ious: [{ id: "i", transaction_id: "dinner", amount_cents: 6000 }],
  };
  feed({
    accounts: [
      { id: "sfA", transactions: [{ id: "posted1", amount: "-144.00", description: "Bistro" }] },
    ],
  });
  const result = await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(result.inserted).toBe(0);
  expect(tables.transactions.find((t) => t.id === "dinner")).toMatchObject({
    stale: false,
    pending: true,
  });
  expect(tables.sync_match_reviews).toContainEqual(
    expect.objectContaining({ source_id: "posted1", candidate_ids: ["dinner"] }),
  );
});

test("a pending charge whose posted amount is refused still posts, keeping its amount", async () => {
  const tables: Record<string, Row[]> = {
    accounts: [{ id: "A", simplefin_id: "sfA", include_pending: true, kind: "credit" }],
    transactions: [pendingRow({ amount_cents: -4000 })],
  };
  feed({ accounts: [{ id: "sfA", transactions: [{ id: "auth1", amount: "-25.00" }] }] });
  const result = await runSync(
    tablesDb(tables, (_row, values) =>
      values.amount_cents !== undefined ? "IOUs exceed the new amount" : undefined,
    ),
    { trigger: "automatic" },
  );
  expect(tables.transactions[0]).toMatchObject({ pending: false, amount_cents: -4000 });
  expect(result.error).toContain("Kept your amount");
});

test("a refused posted amount is recorded as seen, so later syncs don't keep asking to review it", async () => {
  const tables: Record<string, Row[]> = {
    accounts: [{ id: "A", simplefin_id: "sfA", include_pending: true, kind: "credit" }],
    transactions: [pendingRow({ amount_cents: -4000 })],
  };
  const refuse = (_row: Row, values: Row) =>
    values.amount_cents !== undefined ? "IOUs exceed the new amount" : undefined;
  feed({ accounts: [{ id: "sfA", transactions: [{ id: "auth1", amount: "-25.00" }] }] });
  await runSync(tablesDb(tables, refuse), { trigger: "automatic" });
  expect(tables.transactions[0]).toMatchObject({
    amount_cents: -4000,
    bank_observed: { amount_cents: -2500 },
  });
  const again = await runSync(tablesDb(tables, refuse), { trigger: "automatic" });
  expect(again.error ?? "").not.toContain("Review bank correction");
});

test("a card credit correction leaves identical historical debt untouched", async () => {
  const prior = addDays(today(), -1);
  const tables: Record<string, Row[]> = {
    accounts: [
      {
        id: "A",
        simplefin_id: "sfA",
        kind: "credit",
        flip_balance: false,
        include_pending: false,
        sync_start: null,
      },
    ],
    transactions: [pendingRow({ pending: false, amount_cents: 375 })],
    investment_snapshots: [
      { account_id: "A", date: prior, source: "simplefin", value_cents: -375 },
    ],
  };
  feed({
    accounts: [
      { id: "sfA", balance: "-3.75", "balance-date": dayStart(today()) + 43200, transactions: [] },
    ],
  });
  await runSync(tablesDb(tables), { trigger: "automatic" });
  expect(tables.accounts[0].balance_cents).toBe(375);
  expect(tables.investment_snapshots).toMatchObject([
    { date: prior, value_cents: -375 },
    { date: today(), value_cents: 375 },
  ]);
});

test.each([0, -3])(
  "an older reading (%i days) cannot replace the latest balance",
  async (offset) => {
    const at = new Date((dayStart(today()) + 43200) * 1000).toISOString();
    const tables: Record<string, Row[]> = {
      accounts: [
        {
          id: "A",
          simplefin_id: "sfA",
          kind: "checking",
          balance_at: at,
          balance_cents: 5000,
          include_pending: false,
          sync_start: null,
        },
      ],
      transactions: [],
      investment_snapshots: [
        { account_id: "A", date: today(), source: "simplefin", value_cents: 5000 },
      ],
    };
    feed({
      accounts: [
        {
          id: "sfA",
          balance: "10.00",
          "balance-date": dayStart(addDays(today(), offset)) + 3600,
          transactions: [{ id: "new", amount: "-1.00" }],
        },
      ],
    });
    await runSync(tablesDb(tables), { trigger: "automatic" });
    expect(tables.accounts[0]).toMatchObject({ balance_at: at, balance_cents: 5000 });
    expect(tables.investment_snapshots).toMatchObject([{ date: today(), value_cents: 5000 }]);
    expect(tables.transactions).toHaveLength(1);
  },
);

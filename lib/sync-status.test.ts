import { expect, test, vi } from "vitest";
type SyncRun = {
  created_at: string;
  ok: boolean;
  feed_accounts: { id?: string; account_id?: string; ok?: boolean; scope?: string }[];
};
const state = vi.hoisted(() => ({
  runs: [
    {
      created_at: "2026-11-14T14:00:00Z",
      ok: false,
      feed_accounts: [{ account_id: "a", ok: false }],
    },
    {
      created_at: "2026-11-14T13:00:00Z",
      ok: false,
      feed_accounts: [
        { account_id: "a", ok: true },
        { account_id: "b", ok: false },
      ],
    },
    { created_at: "2026-11-14T12:00:00Z", ok: true, feed_accounts: [{ id: "sfA" }, { id: "sfB" }] },
  ] as SyncRun[],
  runReads: 0,
}));
vi.mock("./supabase", async (orig) => ({
  ...(await orig<typeof import("./supabase")>()),
  db: async () => ({
    from(table: string) {
      let rows: Record<string, unknown>[] =
        table === "accounts"
          ? [
              { id: "a", simplefin_id: "sfA" },
              { id: "b", simplefin_id: "sfB" },
            ]
          : [...state.runs];
      // .or/.filter only narrow what the database returns (checked against PostgREST separately); the exact checks run on every row
      const q = {
        select: () => q,
        order: () => q,
        or: () => q,
        filter: () => q,
        eq: (k: string, v: unknown) => {
          if (k === "ok") state.runReads++;
          rows = rows.filter((r) => r[k] === v);
          return q;
        },
        range: (f: number, t: number) => {
          rows = rows.slice(f, t + 1);
          return q;
        },
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(ok),
      };
      return q;
    },
  }),
}));
import { lastSuccessfulSync, syncActivity } from "./sync-status";
test("successful timestamps survive later failed attempts and recognize successful accounts in partial runs", async () => {
  expect(await lastSuccessfulSync("a")).toBe("2026-11-14T13:00:00Z");
  expect(await lastSuccessfulSync("b")).toBe("2026-11-14T12:00:00Z");
  expect(await lastSuccessfulSync()).toBe("2026-11-14T12:00:00Z");
});

test("a successful scoped run does not replace the all-account timestamp", async () => {
  state.runs.unshift({
    created_at: "2026-11-14T15:00:00Z",
    ok: true,
    feed_accounts: [{ id: "sfA", account_id: "a", ok: true, scope: "account" }],
  });
  expect(await lastSuccessfulSync()).toBe("2026-11-14T12:00:00Z");
  expect(await lastSuccessfulSync("a")).toBe("2026-11-14T15:00:00Z");
  state.runs.shift();
});

test("reads further back, a few rows at a time, when the newest runs don't count", async () => {
  const failed = Array.from({ length: 30 }, (_, i) => ({
    created_at: `2026-11-15T${String(23 - Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}:00Z`,
    ok: false,
    feed_accounts: [{ account_id: "a", ok: false }],
  }));
  state.runs.unshift(...failed);
  expect(await lastSuccessfulSync()).toBe("2026-11-14T12:00:00Z");
  expect(await lastSuccessfulSync("a")).toBe("2026-11-14T13:00:00Z");
  state.runs.splice(0, failed.length);
});
test("a manual account skips the provider lookup over every successful run", async () => {
  state.runReads = 0;
  expect(await lastSuccessfulSync("manual")).toBeNull();
  expect(state.runReads).toBe(0);
});

test("the last sync counts as failed when an account failed, not when something only needs review", async () => {
  const lastError = async (run: object | undefined, latest: object | null = null) => {
    const q = {
      select: () => q,
      order: () => q,
      limit: () => q,
      then: (ok: (v: unknown) => unknown) =>
        Promise.resolve({ data: run ? [run] : [], error: null }).then(ok),
    };
    return (
      await syncActivity({
        rpc: async () => ({ data: { active: null, latest, lastFinishedAt: null }, error: null }),
        from: () => q,
      } as never)
    ).lastError;
  };
  expect(await lastError({ ok: true, recent_ok: true, error: null, feed_accounts: [] })).toBeNull();
  expect(
    await lastError({
      ok: false,
      recent_ok: true,
      error: "1 possible statement overlap(s) need review on Accounts.",
      feed_accounts: [{ account_id: "a", ok: true }],
    }),
  ).toBeNull();
  expect(
    await lastError({
      ok: false,
      recent_ok: false,
      error: "Bank B: Timeout",
      feed_accounts: [{ account_id: "b", ok: false }],
    }),
  ).toBe("Bank B: Timeout");
  expect(
    await lastError({
      ok: false,
      recent_ok: false,
      error: "SimpleFIN is down",
      feed_accounts: null,
    }),
  ).toBe("SimpleFIN is down");
  expect(await lastError(undefined, { outcome: "interrupted" })).toBe("It was interrupted");
  expect(await lastError(undefined)).toBeNull();
});

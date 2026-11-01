import { afterEach, beforeEach, expect, it, vi } from "vitest";
const runSync = vi.hoisted(() => vi.fn(async () => ({ ok: true, inserted: 0 })));
const auth = vi.hoisted(() => ({ getClaims: vi.fn() }));
const SyncDeferred = vi.hoisted(
  () =>
    class extends Error {
      constructor(
        readonly outcome: string,
        readonly retryAt: string,
      ) {
        super(outcome);
      }
    },
);
const syncActivity = vi.hoisted(() => vi.fn(async () => ({ lastError: "Bank B: Timeout" })));
vi.mock("@/lib/sync/run", () => ({ runSync, SyncDeferred }));
vi.mock("@/lib/sync-status", () => ({ syncActivity }));
vi.mock("@/lib/supabase", () => ({ serviceDb: () => ({}), db: async () => ({ auth }) }));
import { GET, POST } from "./route";

const call = (auth?: string) =>
  GET(new Request("http://x/api/sync", auth ? { headers: { authorization: auth } } : {}));
beforeEach(() => {
  runSync.mockClear();
  auth.getClaims.mockReset();
  vi.stubEnv("CRON_SECRET", "s3cret");
  vi.stubEnv("OWNER_ID", "owner");
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "https://bank.test");
});
afterEach(() => vi.unstubAllEnvs());

it("runs the sync only for the exact cron secret", async () => {
  expect((await call()).status).toBe(401);
  expect((await call("Bearer wrong!")).status).toBe(401);
  expect((await call("Bearer s3cre")).status).toBe(401);
  expect(runSync).not.toHaveBeenCalled();
  expect((await call("Bearer s3cret")).status).toBe(200);
  expect(runSync).toHaveBeenCalledOnce();
});

const manual = (body: object, origin: string | null = "http://x") =>
  POST(
    new Request("http://internal/api/sync", {
      method: "POST",
      headers: origin ? { host: "x", origin } : { host: "x" },
      body: JSON.stringify(body),
    }),
  );

it("requires a same-origin authenticated owner for manual sync", async () => {
  expect((await manual({}, null)).status).toBe(403);
  expect((await manual({}, "http://other")).status).toBe(403);
  expect((await manual({}, "http://internal")).status).toBe(403);
  auth.getClaims.mockResolvedValue({ data: null });
  expect((await manual({})).status).toBe(401);
  auth.getClaims.mockResolvedValue({ data: { claims: { sub: "someone-else" } } });
  expect((await manual({})).status).toBe(401);
  expect(runSync).not.toHaveBeenCalled();
});

it("passes a valid account and the manual trigger to the shared sync engine", async () => {
  auth.getClaims.mockResolvedValue({ data: { claims: { sub: "owner" } } });
  expect((await manual({ accountId: "bad" })).status).toBe(400);
  expect(runSync).not.toHaveBeenCalled();
  const accountId = "00000000-0000-4000-8000-000000000001";
  expect((await manual({ accountId })).status).toBe(200);
  expect(runSync).toHaveBeenCalledWith({ auth }, { trigger: "manual", accountId });
});

it("refuses everything when no secret is configured", async () => {
  delete process.env.CRON_SECRET;
  expect((await call("Bearer ")).status).toBe(401);
  expect(runSync).not.toHaveBeenCalled();
});

it("answers a manual sync with the reason when no bank connection is configured", async () => {
  vi.stubEnv("SIMPLEFIN_ACCESS_URL", "");
  auth.getClaims.mockResolvedValue({ data: { claims: { sub: "owner" } } });
  const response = await manual({});
  expect(response.status).toBe(400);
  expect((await response.json()).error).toContain("not set up");
  expect(runSync).not.toHaveBeenCalled();
});

it("tells a manual sync apart: already running, or too soon after one that failed", async () => {
  auth.getClaims.mockResolvedValue({ data: { claims: { sub: "owner" } } });
  runSync.mockRejectedValueOnce(new SyncDeferred("busy", "2026-12-26T00:00:00Z"));
  expect((await manual({})).status).toBe(409);
  runSync.mockRejectedValueOnce(new SyncDeferred("cooldown", "2026-12-26T00:00:00Z"));
  const cooldown = await manual({});
  expect(cooldown.status).toBe(429);
  expect((await cooldown.json()).lastError).toBe("Bank B: Timeout");
});

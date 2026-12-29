import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const call = (authorization?: string) =>
  GET(
    new Request("http://localhost/api/rebuild", {
      headers: authorization ? { authorization } : {},
    }),
  );
const hook = vi.fn(async () => new Response("{}", { status: 201 }));

beforeEach(() => {
  hook.mockClear();
  vi.stubGlobal("fetch", hook);
  vi.stubEnv("CRON_SECRET", "s3cret");
  vi.stubEnv("DEPLOY_HOOK_URL", "https://hooks.example.test/deploy");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("posts to the deploy hook with the right secret", async () => {
  expect((await call("Bearer s3cret")).status).toBe(200);
  expect(hook).toHaveBeenCalledWith("https://hooks.example.test/deploy", { method: "POST" });
});

it("refuses a missing or wrong secret, and never matches an unset one", async () => {
  expect((await call()).status).toBe(401);
  expect((await call("Bearer wrong!")).status).toBe(401);
  vi.stubEnv("CRON_SECRET", "");
  expect((await call("Bearer ")).status).toBe(401);
  expect((await call("Bearer undefined")).status).toBe(401);
  expect(hook).not.toHaveBeenCalled();
});

it("reports a hook that is missing or fails", async () => {
  hook.mockResolvedValueOnce(new Response("", { status: 500 }));
  expect((await call("Bearer s3cret")).status).toBe(502);
  vi.stubEnv("DEPLOY_HOOK_URL", "");
  expect((await call("Bearer s3cret")).status).toBe(500);
});

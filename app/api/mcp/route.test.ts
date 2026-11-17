import { expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  handlers: new Map<
    string,
    (args: unknown, ctx: unknown) => Promise<{ isError?: boolean; content: { text: string }[] }>
  >(),
  sync: vi.fn().mockResolvedValue({ inserted: 2, merged: 1, error: "Bank unavailable" }),
  transport: vi.fn<(request: Request) => Promise<Response>>(),
  options: {} as { maxSubscriptions?: number },
}));
vi.mock("mcp-handler", () => ({
  createMcpHandler: (register: (server: unknown) => void, options: typeof state.options) => {
    register({
      registerTool: (name: string, _options: unknown, fn: never) => state.handlers.set(name, fn),
    });
    state.options = options;
    return state.transport;
  },
  withMcpAuth: (handler: unknown) => handler,
}));
vi.mock("@/lib/sync/run", () => ({ runSync: state.sync }));
vi.mock("@/lib/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase")>()),
  tokenDb: () => ({}),
}));
import { POST } from "./route";
it("marks a partial sync with provider errors as an MCP error while keeping progress counts", async () => {
  const r = await state.handlers.get("sync_now")!({}, { http: { authInfo: { token: "sandbox" } } });
  expect(r.isError).toBe(true);
  expect(r.content[0].text).toContain("2 new, 1 matched");
  expect(r.content[0].text).toContain("Bank unavailable");
});

it("rejects persistent subscriptions and ends a stalled request before the function deadline", async () => {
  expect(state.options.maxSubscriptions).toBe(0);
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
  state.transport.mockImplementationOnce(() => new Promise(() => {}));
  try {
    const result = POST(new Request("https://app.test/api/mcp", { method: "POST" }));
    deadline.abort();
    const response = await result;
    expect(timeout).toHaveBeenCalledWith(265_000);
    expect(response.status).toBe(504);
    expect((await response.json()).error).toContain("Check whether any write was saved");
    expect(state.transport.mock.lastCall?.[0].signal.aborted).toBe(true);
  } finally {
    timeout.mockRestore();
  }
});

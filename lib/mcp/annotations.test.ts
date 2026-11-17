import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { MCP_INSTRUCTIONS } from "./instructions";

const { getClaims } = vi.hoisted(() => ({ getClaims: vi.fn() }));
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@supabase/supabase-js")>()),
  // getUser is the live session check: a revoked token still has valid claims but no user
  createClient: () => ({
    auth: {
      getClaims,
      getUser: async (token: string) => ({
        data: {
          user: token === "owner" || token === "browser-session" ? { id: "test-owner" } : null,
        },
      }),
    },
  }),
}));

// Independent inventory: a new tool must be classified deliberately before this test passes.
const reads = [
  "get_cards",
  "get_trip",
  "get_subscriptions",
  "get_net_worth",
  "get_wallet",
  "get_spending",
  "get_income",
  "review_money",
  "search_transactions",
  "get_transaction",
  "list_categories",
  "detect_recurring_charges",
  "query",
];
const additive = ["add_inquiries", "add_transaction"];
const destructive = [
  "edit_transactions",
  "set_transaction_splits",
  "rename_category",
  "merge_categories",
  "undo_match",
  "undo_change",
  "delete_rows",
  "restore_archived",
  "save_account",
  "sync_now",
  "resolve_sync_match",
  "dismiss_pending_sync_match",
  "update_settings",
  "save_iou",
  "allocate_shared_expense",
  "record_repayment",
  "settle_person",
  "edit_person",
  "save_expected",
  "reconcile_receipt",
  "save_card",
  "save_card_statement",
  "save_card_payment",
  "save_card_benefit",
  "save_benefit_use",
  "edit_inquiry",
  "save_travel_credit",
  "save_credit_use",
  "save_trip",
  "save_trip_item",
  "save_flight",
  "save_points",
  "save_subscription",
  "save_holding",
];
// Merged into the tools above; no text a client reads may still send it to one of these.
const removed = [
  "delete_row",
  "delete_transactions",
  "delete_travel_credit",
  "delete_credit_use",
  "delete_trip",
  "delete_trip_item",
  "remove_item",
  "record_credit_use",
  "edit_credit_use",
  "record_benefit_use",
  "edit_benefit_use",
  "add_iou",
  "edit_iou",
  "track_expected",
  "edit_followup",
  "close_followup",
  "update_points",
  "update_points_balances",
  "update_account_sync",
];
type Tool = { name: string; description: string; annotations: Record<string, boolean> };
let POST: typeof import("../../app/api/mcp/route").POST;

async function rpc(method: string, token?: string) {
  return POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }),
    }),
  );
}

beforeAll(async () => {
  vi.stubEnv("OWNER_ID", "test-owner");
  getClaims.mockImplementation(async (token: string) =>
    token === "invalid"
      ? { data: null, error: { message: "Invalid token" } }
      : {
          data: {
            claims: {
              sub: ["owner", "revoked", "browser-session"].includes(token)
                ? "test-owner"
                : "another-user",
              ...(token === "browser-session" ? {} : { client_id: "claude" }),
            },
          },
          error: null,
        },
  );
  ({ POST } = await import("../../app/api/mcp/route"));
});
afterAll(() => vi.unstubAllEnvs());

describe("MCP tools/list wire annotations", () => {
  it("advertises the complete inventory with explicit, accurate hints through the real serializer", async () => {
    const res = await rpc("tools/list", "owner");
    expect(res.status).toBe(200);
    const body = await res.text();
    const payload = JSON.parse(
      res.headers.get("content-type")?.includes("text/event-stream")
        ? body
            .split("\n")
            .find((line) => line.startsWith("data:"))!
            .slice(5)
        : body,
    );
    expect(payload.error).toBeUndefined();
    const tools: Tool[] = payload.result.tools;
    expect(tools.map((t) => t.name).sort()).toEqual([...reads, ...additive, ...destructive].sort());
    for (const t of tools) {
      expect(t.annotations, t.name).toMatchObject({
        readOnlyHint: reads.includes(t.name),
        destructiveHint: destructive.includes(t.name),
        openWorldHint: false,
      });
      expect(t.description, t.name).not.toMatch(/no confirmation/i);
    }
    expect(`${JSON.stringify(tools)} ${MCP_INSTRUCTIONS}`).not.toMatch(
      new RegExp(`\\b(${removed.join("|")})\\b`),
    );
    expect(tools.find((t) => t.name === "sync_now")!.annotations.idempotentHint).toBe(false);
  });

  it.each([undefined, "invalid", "non-owner", "revoked", "browser-session"])(
    "rejects tools/list for %s credentials",
    async (token) => {
      expect((await rpc("tools/list", token)).status).toBe(401);
    },
  );
});

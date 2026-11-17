import { expect, it, vi } from "vitest";
import type { Db } from "./supabase";
import { runTrackerTool } from "./mcp/tools";

const id = "a2000000-0000-4000-8000-000000000001";
it("sets or clears flags through undoable tag edits", async () => {
  const rpc = vi.fn(async () => ({ data: { updated: 1, log: "log" }, error: null }));
  const db = { rpc } as unknown as Db;
  await runTrackerTool(db, "edit_transactions", {
    changes: [{ id, category: "Food", add_tags: ["travel", "flagged"] }],
  });
  expect(rpc).toHaveBeenLastCalledWith("edit_transactions_now", {
    p_changes: [{ id, category: "Food", add_tags: ["travel", "flagged"] }],
  });
  await runTrackerTool(db, "edit_transactions", { changes: [{ id, remove_tags: ["flagged"] }] });
  expect(rpc).toHaveBeenLastCalledWith("edit_transactions_now", {
    p_changes: [{ id, remove_tags: ["flagged"] }],
  });
});

it("MCP searches the same Uncategorized view as the UI, and flags independently", async () => {
  const calls: [string, unknown[]][] = [];
  const builder: object = new Proxy(
    {},
    {
      get: (_, key: string) =>
        key === "then"
          ? (resolve: (r: unknown) => unknown) =>
              Promise.resolve({ data: [], error: null }).then(resolve)
          : (...args: unknown[]) => {
              calls.push([key, args]);
              return builder;
            },
    },
  );
  const db = {
    from: (table: string) => {
      calls.push(["from", [table]]);
      return builder;
    },
  } as unknown as Db;
  await runTrackerTool(db, "search_transactions", { uncategorized: true, tag: "flagged" });
  expect(calls).toContainEqual(["from", ["uncategorized_transactions"]]);
  expect(calls).toContainEqual(["contains", ["tags", ["flagged"]]]);
  expect(calls.some(([method]) => method === "is")).toBe(false);
});

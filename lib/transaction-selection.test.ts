import { expect, it } from "vitest";
import { toggleTransactionSelection as toggle } from "./transaction-selection";
import { bulkTransactionSchema } from "./bulk-transactions";
it("selects and deselects contiguous visible ranges in either direction", () => {
  const ids = ["a", "b", "c", "d"];
  expect([...toggle(new Set(["a"]), ids, "c", "a", true)]).toEqual(["a", "b", "c"]);
  expect([...toggle(new Set(["d"]), ids, "b", "d", true)]).toEqual(["d", "b", "c"]);
  expect([...toggle(new Set(ids), ids, "b", "d", true)]).toEqual(["a"]);
  expect([...toggle(new Set(["gone"]), ids, "a", "gone", true)]).toEqual(["a"]);
  expect([...toggle(new Set(["a"]), ids, "a")]).toEqual([]);
});
it("validates bulk inputs, deletion confirmation and tag clearing", () => {
  const ids = ["20000000-0000-4000-8000-000000000001"];
  expect(bulkTransactionSchema.safeParse({ ids, action: "delete" }).success).toBe(false);
  expect(
    bulkTransactionSchema.safeParse({ ids, action: "delete", confirm_delete: true }).success,
  ).toBe(true);
  expect(bulkTransactionSchema.safeParse({ ids: [...ids, ...ids], action: "review" }).success).toBe(
    false,
  );
  expect(bulkTransactionSchema.safeParse({ ids: [], action: "review" }).success).toBe(false);
  expect(bulkTransactionSchema.safeParse({ ids, action: "category" }).success).toBe(false);
  expect(bulkTransactionSchema.safeParse({ ids, action: "category", category: "" }).success).toBe(
    true,
  );
  expect(
    bulkTransactionSchema.safeParse({ ids, action: "tags", tags: [], tag_mode: "replace" }).success,
  ).toBe(true);
  expect(bulkTransactionSchema.safeParse({ ids, action: "tags", tags: [] }).success).toBe(false);
  expect(
    bulkTransactionSchema.safeParse({ ids, action: "tags", tags: ["x".repeat(51)] }).success,
  ).toBe(false);
});

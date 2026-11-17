import { describe, expect, it } from "vitest";
import { schemas as t } from "./test-tools";

describe("tracker tools input", () => {
  const id = "20000000-0000-4000-8000-000000000001";
  it("validates edits and refund links and has no category splitting", () => {
    expect("split_transaction" in t).toBe(false);
    expect(
      t.edit_transactions.safeParse({
        changes: [{ id, refund_of: id, refund_kind: "reimbursement" }],
      }).success,
    ).toBe(true);
    expect(t.edit_transactions.safeParse({ changes: [{ id, refund_of: null }] }).success).toBe(
      true,
    );
    expect(
      t.edit_transactions.safeParse({ changes: [{ id, refund_of: id, refund_kind: "income" }] })
        .success,
    ).toBe(false);
    expect(
      t.edit_transactions.safeParse({
        changes: [
          { id, note: "a" },
          { id, note: "b" },
        ],
      }).success,
    ).toBe(false);
    expect(t.edit_transactions.safeParse({ changes: [{ id, amount: 12.345 }] }).success).toBe(
      false,
    );
    expect(
      t.edit_transactions.safeParse({
        changes: Array.from({ length: 201 }, (_, i) => ({
          id: `20000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          note: "x",
        })),
      }).success,
    ).toBe(false);
  });
});

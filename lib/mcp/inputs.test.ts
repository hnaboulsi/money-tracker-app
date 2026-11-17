import { describe, expect, it } from "vitest";
import { allSchemas as reviewSchemas, schemas as saveSchemas } from "./test-tools";

describe("review tool inputs", () => {
  const id = "20000000-0000-4000-8000-000000000001";
  it("rejects invalid dates and nonpositive expectations", () => {
    const input = { purchase_id: id, amount: 8, due_on: "2026-06-30" };
    expect(reviewSchemas.track_expected.safeParse(input).success).toBe(true);
    for (const patch of [
      { amount: 0 },
      { amount: -8 },
      { amount: Infinity },
      { amount: 0.001 },
      { amount: 1e20 },
      { due_on: "2026-02-30" },
    ])
      expect(reviewSchemas.track_expected.safeParse({ ...input, ...patch }).success).toBe(false);
  });

  it("accepts multi-bureau inquiries and rejects repeated bureaus", () => {
    const inquiry = {
      lender: "First Bank",
      date: "2025-03-10",
      bureaus: ["experian", "equifax", "transunion"],
    };
    expect(reviewSchemas.add_inquiries.safeParse({ inquiries: [inquiry] }).success).toBe(true);
    expect(
      reviewSchemas.add_inquiries.safeParse({
        inquiries: [{ ...inquiry, bureaus: ["experian", "experian"] }],
      }).success,
    ).toBe(false);
  });
  it("keeps unknown card fees distinct from zero and accepts zero points", () => {
    const card = {
      name: "Shared card",
      account_id: null,
      annual_fee: null,
      open_date: "2025-03-10",
      fee_date: null,
      memo: "Shared with Maya",
    };
    expect(saveSchemas.save_card.parse(card).annual_fee).toBeNull();
    expect(
      reviewSchemas.update_points_balances.parse({
        programs: [{ program: "British Airways", balance: 0 }],
      }).programs[0].balance,
    ).toBe(0);
    expect(
      reviewSchemas.update_points_balances.safeParse({
        programs: [
          { program: "British Airways", balance: 0 },
          { program: "british airways", balance: 8 },
        ],
      }).success,
    ).toBe(false);
  });
});

import { expect, test } from "vitest";
import { transactionDaySpending } from "./transaction-display";

test("day totals include posted purchases only", () => {
  expect(
    transactionDaySpending([
      { amount_cents: -1200 },
      { amount_cents: 900, spending_type: "income" },
      { amount_cents: -400, spending_type: "transfer" },
      { amount_cents: 1200, refund_of: "buy" },
      { amount_cents: -600, pending: true },
    ]),
  ).toBe(1200);
});

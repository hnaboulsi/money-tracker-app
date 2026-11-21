import { expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { breakdown } from "@/lib/reimburse";
import { BreakdownCard } from "./breakdown";

test("the card lists credits, what is owed and the projected cost", () => {
  const b = breakdown({
    purchases: [{ amount_cents: -3000 }, { amount_cents: -3000 }],
    refunds: [{ amount_cents: 1500, refund_kind: "credit" }],
    followups: [{ expected_cents: 1500, received_cents: 0, closed: false }],
    owed: [{ person: "Maya", owed_cents: 3000, repaid_cents: 0, status: "unpaid" }],
  });
  const text = renderToStaticMarkup(<BreakdownCard b={b} title="Shared streaming plan" />)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  for (const s of [
    "Awaiting repayment",
    "Original purchases $60.00",
    "Credits received −$15.00",
    "Credits expected −$15.00",
    "Maya owes · Unpaid $30.00",
    "Projected personal cost $0.00",
    "Actual cost so far: $45.00",
  ])
    expect(text).toContain(s);
});

test("an unmatched reimbursement shows a review state and a cost range", () => {
  const b = breakdown({
    purchases: [{ amount_cents: -5000 }],
    refunds: [{ amount_cents: 2500, refund_kind: "reimbursement", refund_of: "purchase" }],
    followups: [],
    owed: [
      {
        person: "Maya",
        purchase_id: "purchase",
        owed_cents: 2500,
        repaid_cents: 0,
        status: "unpaid",
      },
    ],
  });
  const text = renderToStaticMarkup(<BreakdownCard b={b} />)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  expect(text).toContain("Review repayment");
  expect(text).toContain("Maya owes · Unpaid $25.00");
  expect(text).toContain("$0.00 – $25.00");
  expect(text).toContain("A linked reimbursement may cover an open IOU");
  expect(text).not.toContain("Settled");
});

import { expect, test } from "vitest";
import { cancellationLoss, expiredCredit } from "./flights";

const f = (o: object) => ({
  id: "f",
  status: "cancelled",
  cash_cents: 0,
  fare_cents: null,
  refunded_cents: 0,
  ...o,
});
const c = (o: object) => ({
  from_flight_id: "f",
  kind: "cancellation",
  amount_cents: 0,
  remaining_cents: 0,
  expires_on: null,
  ...o,
});

test("cancellation loss counts only cash refunds and credit that returns the ticket's value", () => {
  // A $300 fare ($60 card + $240 portal credit) → $220 eCredit: the loss is the $80 penalty
  expect(
    cancellationLoss(f({ fare_cents: 30000, cash_cents: 6000 }), [
      c({ amount_cents: 22000, remaining_cents: 22000, expires_on: "2027-02-10" }),
    ]),
  ).toBe(8000);
  // $500 → $120 cash + $340 restored credit = $40 penalty; goodwill and price-match are not refunds of the ticket
  const extras = [
    c({ kind: "restored", amount_cents: 34000 }),
    c({ kind: "goodwill", amount_cents: 5000 }),
    c({ kind: "price_match", amount_cents: 3000 }),
  ];
  expect(
    cancellationLoss(f({ fare_cents: 50000, cash_cents: 14000, refunded_cents: 12000 }), extras),
  ).toBe(4000);
  // flown bookings never count, and a full refund is no loss
  expect(cancellationLoss(f({ status: "flown", cash_cents: 500 }), [])).toBe(0);
  expect(cancellationLoss(f({ cash_cents: 7500, refunded_cents: 7500 }), [])).toBe(0);
});

test("forfeited value plus the credit that expired unused add up to what was paid, once", () => {
  const credit = [c({ amount_cents: 4500, remaining_cents: 4500, expires_on: "2024-03-15" })];
  expect(
    cancellationLoss(f({ cash_cents: 20000 }), credit) + expiredCredit(credit, "2026-10-31"),
  ).toBe(20000);
  // before it expired it was still value, not a loss
  expect(expiredCredit(credit, "2024-03-01")).toBe(0);
});

test("a confirmed expired credit is a loss even when its exact date is unknown", () => {
  expect(expiredCredit([c({ remaining_cents: 600, expiry_status: "expired" })], "2026-10-31")).toBe(
    600,
  );
  expect(
    expiredCredit([c({ remaining_cents: 700, expiry_status: "no_expiration" })], "2026-10-31"),
  ).toBe(0);
});

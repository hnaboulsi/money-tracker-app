import { test, expect } from "vitest";
import { reconcileShares } from "./iou-reconciliation";
const entry = (date: string, amount_cents: number, transaction_id: string | null = null) => ({
  date,
  amount_cents,
  transaction_id,
});
const older = { purchase_id: "a", owed_cents: 500, repaid_cents: 100 };
const newer = { purchase_id: "b", owed_cents: 700, repaid_cents: 0 };
test("separates periods without changing gross shares", () => {
  const ledger = [
    entry("01", 500, "a"),
    entry("02", -100, "a"),
    entry("03", -400),
    entry("04", 700, "b"),
  ];
  expect(reconcileShares(ledger, [older, newer], 700)).toEqual({
    open: [newer],
    through: "03",
    ambiguous: false,
  });
  expect(reconcileShares(ledger.slice(0, 3), [older], 0).open).toEqual([]);
});
test("no automatic attribution for partial offsets, same-day activity or crossing links", () => {
  for (const ledger of [
    [entry("01", 400, "a"), entry("02", -200), entry("03", 700, "b")],
    [entry("01", 400, "a"), entry("02", -400), entry("02", 700, "b")],
    [
      entry("01", 500, "a"),
      entry("02", -500),
      entry("03", -100, "a"),
      entry("04", 700, "b"),
      entry("04", 100),
    ],
  ]) {
    const result = reconcileShares(
      ledger,
      [older, newer],
      ledger.reduce((n, e) => n + e.amount_cents, 0),
    );
    expect(result.ambiguous).toBe(true);
    expect(result.open).toEqual([older, newer]);
  }
});

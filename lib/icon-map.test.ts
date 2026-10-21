import { expect, test } from "vitest";
import { iconForName, navigationIcon, transactionIcon, transactionTint } from "./icon-map";
test.each([
  ["Food & Dining:Restaurants", "restaurant"],
  ["Food & Dining:Groceries", "groceries"],
  ["Food & Dining:Coffee", "coffee"],
  ["Travel:Hotel", "hotel"],
  ["Travel:Flights", "flight"],
  ["Entertainment:Music", "music"],
  ["Home:Household Supplies", "home"],
  ["Unknown custom category", "unknown"],
  ["Uber Eats Denver CO", "restaurant"],
  ["Uber ride", "car"],
])("%s uses %s", (name, expected) => expect(iconForName(name)).toBe(expected));
test("explicit financial context wins without modifying the underlying category or merchant", () => {
  const t = { category: "Food", merchant: "Uber Eats", spendingType: "transfer", refundOf: null };
  expect(transactionIcon(t)).toBe("transfer");
  expect(t.category).toBe("Food");
  expect(transactionIcon({ ...t, spendingType: "income" })).toBe("income");
  expect(transactionIcon({ ...t, spendingType: "expense", refundOf: "original" })).toBe(
    "restaurant",
  );
  expect(transactionIcon({ ...t, spendingType: "expense", category: null })).toBe("restaurant");
  expect(navigationIcon("/payments")).toBe("wallet");
  expect(navigationIcon("/archive")).toBe("archive");
});

test("uncategorized rows with an unknown merchant get the dashed tile, and categories take their Spending tint", () => {
  expect(transactionIcon({ category: null, merchant: "XYZ 123" })).toBe("uncategorized");
  expect(transactionIcon({ category: "Uncategorized", merchant: "XYZ 123" })).toBe("uncategorized");
  expect(transactionTint("uncategorized", null)).toContain("gray");
  expect(transactionTint("restaurant", "Food & Dining:Coffee Shops")).toBe("var(--cat-food)");
  expect(transactionTint("refund", null)).toBe("var(--tint-refund)");
});

import { expect, test } from "vitest";
import { transactionExportRows } from "./export-rows";

const t = (o: object) => ({
  id: "a",
  date: "2026-10-28",
  amount_cents: -10000,
  memo: "Costco",
  description: "COSTCO WHSE #1",
  category: "Shopping",
  note: null,
  spending_type: "auto",
  tags: [],
  pending: false,
  accounts: { name: "Travel Card" },
  ...o,
});

test("dollars and names; a split becomes one row per category that still adds up to the purchase", () => {
  const rows = transactionExportRows(
    [
      t({}),
      t({
        id: "b",
        amount_cents: 2500,
        memo: "Refund",
        category: null,
        spending_type: "income",
        tags: ["work"],
        pending: true,
      }),
    ],
    [
      {
        transaction_id: "a",
        category: "Food & Dining:Groceries",
        amount_cents: 6000,
        description: "",
      },
      { transaction_id: "a", category: "Home", amount_cents: 4000, description: "paper towels" },
    ],
  );
  expect(rows.map((r) => [r.Category, r.Amount, r.Note, r.Account])).toEqual([
    ["Food & Dining:Groceries", -60, "", "Travel Card"],
    ["Home", -40, "paper towels", "Travel Card"],
    ["Uncategorized", 25, "", "Travel Card"],
  ]);
  expect(rows[2]).toMatchObject({ "Counts as": "Income", Tags: "work", Status: "Pending" });
  expect(rows.slice(0, 2).reduce((s, r) => s + r.Amount, 0)).toBe(-100);
});

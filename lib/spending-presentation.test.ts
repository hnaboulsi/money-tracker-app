import { expect, test } from "vitest";
import { cumulativeSpending } from "./spending-overview";
import { biggestPurchases, spendingColor, spendingComposition } from "./spending-presentation";

test("daily cumulative spending uses recorded dates and refunds, including days with no entries", () => {
  const points = cumulativeSpending(
    [
      { date: "2024-02-01", spent_cents: 1000 },
      { date: "2024-02-03", spent_cents: -200 },
      { date: "2024-02-03", spent_cents: 50 },
    ],
    "2024-02",
    "2024-02-04",
  );
  expect(points.map((p) => p.value_cents)).toEqual([1000, 1000, 850, 850]);
  expect(points.at(-1)?.date).toBe("2024-02-04");
  expect(cumulativeSpending([], "2024-02", "2026-11-14")).toHaveLength(29);
  expect(cumulativeSpending([], "2026", "2026-01-02")).toHaveLength(2);
});
test("positive category amounts minus separate credits reconcile exactly with net; zero rows are hidden", () => {
  const groups = [
    { category: "Food & Dining", spent_cents: 12500 },
    { category: "Shopping", spent_cents: 7500 },
    { category: "Fee refund", spent_cents: -3000 },
    { category: "Empty", spent_cents: 0 },
  ];
  const composition = spendingComposition(groups);
  expect(composition.positive).toHaveLength(2);
  expect(composition.positive_cents).toBe(20000);
  expect(composition.positive_cents - composition.credits_cents).toBe(
    groups.reduce((s, g) => s + g.spent_cents, 0),
  );
  expect(spendingComposition(groups.filter((g) => g.spent_cents > 0)).credits_cents).toBe(0);
});
test("category colors depend only on category names and retain the specified assignments", () => {
  expect(spendingColor("Food & Dining:Groceries")).toBe("var(--cat-food)");
  expect(spendingColor("Shopping")).toBe("var(--cat-shopping)");
  expect(spendingColor("Bills & Utilities")).toBe("var(--cat-bills)");
  expect(spendingColor("Unknown")).toBe("var(--cat-other)");
});

test("biggest purchases aggregate splits, net linked refunds and exclude fully offset purchases", () => {
  const base = { date: "2026-08-01", display_name: "Hotel", category: "Travel", refund_of: null };
  const rows = [
    { ...base, id: "buy", spent_cents: 12000 },
    { ...base, id: "refund", refund_of: "buy", spent_cents: -12000 },
    { ...base, id: "other", spent_cents: 3000 },
    { ...base, id: "other", spent_cents: 700 },
  ];
  expect(biggestPurchases(rows)).toEqual([
    expect.objectContaining({ id: "other", amount_cents: 3700 }),
  ]);
  expect(biggestPurchases(rows, new Set(["other"]))).toEqual([]);
});

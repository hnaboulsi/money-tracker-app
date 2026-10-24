import { expect, it } from "vitest";
import { CARD_COLORS, defaultCardColor, validCardColor } from "./card-colors";
import { cardColors } from "./ledger-rows";
import { transactionIcon, transactionTint } from "./icon-map";
it("assigns repeatable preset defaults", () => {
  expect(CARD_COLORS).toContain(defaultCardColor("My card"));
  expect(defaultCardColor("My card")).toBe(defaultCardColor("MY CARD"));
});
it("rejects malformed and unsafe colors", () => {
  for (const value of ["red", "#123", "#1234567", "#zzzzzz", "url(x)", ""])
    expect(validCardColor(value)).toBe(false);
  expect(validCardColor("#aB12eF")).toBe(true);
});
it("uses refund categories and tints known financial contexts", () => {
  expect(
    transactionIcon({ category: "Travel:Hotel", merchant: "Refund", refundOf: "purchase" }),
  ).toBe("hotel");
  expect(transactionIcon({ merchant: "Refund", refundOf: "purchase" })).toBe("refund");
  expect(
    transactionIcon({ category: "Custom category", merchant: "Refund", refundOf: "purchase" }),
  ).toBe("unknown");
  for (const kind of ["income", "transfer", "refund"] as const)
    expect(transactionTint(kind)).not.toContain("gray");
  expect(transactionTint("unknown")).toContain("gray");
});
it("shows a card account with no chosen color in gray, whatever its issuer", async () => {
  const tables: Record<string, unknown[]> = {
    accounts: [
      { id: "a", name: "Chase Everyday Card" },
      { id: "b", name: "American Express Travel Card" },
    ],
    cards: [{ account_id: "a", color: "#117ACA" }],
  };
  const db = {
    from: (t: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve({ data: tables[t], error: null }).then(ok),
      };
      return q;
    },
  };
  expect(await cardColors(db as never)).toEqual({
    "Chase Everyday Card": "#117ACA",
    "American Express Travel Card": "var(--ui-gray)",
  });
});

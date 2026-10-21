export type SpendingDay = { date: string; value_cents: number };
const CATEGORY_TOKENS: Record<string, string> = {
  "Food & Dining": "food",
  Shopping: "shopping",
  "Bills & Utilities": "bills",
  "Auto & Transport": "auto",
  Travel: "travel",
  Home: "home",
  "Health & Fitness": "health",
  "Personal Care": "personal",
  "Gifts & Donations": "gifts",
  Entertainment: "entertainment",
  "Fees & Charges": "other",
  Education: "education",
  Investments: "investments",
  Pets: "pets",
};
export const spendingColor = (category: string) =>
  `var(--cat-${CATEGORY_TOKENS[category.split(":")[0]] ?? "other"})`;
export function spendingComposition(groups: { category: string; spent_cents: number }[]) {
  const positive = groups.filter((g) => g.spent_cents > 0);
  const negative = groups.filter((g) => g.spent_cents < 0);
  return {
    positive,
    positive_cents: positive.reduce((s, g) => s + g.spent_cents, 0),
    credits_cents: negative.reduce((s, g) => s - g.spent_cents, 0),
    negative,
  };
}
type BiggestEntry = {
  id: string;
  date: string;
  spent_cents: number;
  display_name: string;
  category: string;
  refund_of: string | null;
  entry_kind?: string;
};
export function biggestPurchases(entries: BiggestEntry[], fullyOffset: Set<string> = new Set()) {
  const by = new Map<
    string,
    { id: string; date: string; merchant: string; category: string; amount_cents: number }
  >();
  for (const e of entries) {
    const id = e.refund_of ?? e.id;
    if (
      ["wallet_use", "external_share", "cash_repayment", "bank_repayment"].includes(
        e.entry_kind ?? "",
      ) ||
      fullyOffset.has(id)
    )
      continue;
    const current = by.get(id);
    if (!current && e.spent_cents > 0 && !e.refund_of)
      by.set(id, {
        id,
        date: e.date,
        merchant: e.display_name,
        category: e.category,
        amount_cents: 0,
      });
  }
  for (const e of entries) {
    const row = by.get(e.refund_of ?? e.id);
    if (row) row.amount_cents += e.spent_cents;
  }
  return [...by.values()]
    .filter((r) => r.amount_cents > 0)
    .sort((a, b) => b.amount_cents - a.amount_cents)
    .slice(0, 4);
}

// The readable transactions export: one row per transaction, newest first, account names and dollars.
// A split purchase becomes one row per category (signed like the purchase), so the Amount column still adds up to the bank total.
type Txn = {
  id: string;
  date: string;
  amount_cents: number;
  memo: string;
  description: string | null;
  category: string | null;
  note: string | null;
  spending_type: string;
  tags: string[] | null;
  pending: boolean;
  accounts: { name: string } | null;
};
type Allocation = {
  transaction_id: string;
  category: string;
  amount_cents: number;
  description: string;
};

const COUNTS_AS: Record<string, string> = {
  auto: "",
  expense: "Spending",
  income: "Income",
  transfer: "Transfer",
};

export function transactionExportRows(txns: Txn[], allocations: Allocation[]) {
  const splits = Map.groupBy(allocations, (a) => a.transaction_id);
  return txns.flatMap((t) => {
    // Amount is a number, so spreadsheets can sum it (as text, a "-" amount would also be escaped as a formula)
    const row = (category: string | null, cents: number, note: string | null) => ({
      Date: t.date,
      Account: t.accounts?.name ?? "",
      Merchant: t.memo,
      Category: category || "Uncategorized",
      Amount: cents / 100,
      Note: note ?? "",
      "Counts as": COUNTS_AS[t.spending_type] ?? t.spending_type,
      Tags: (t.tags ?? []).join(", "),
      "Bank description": t.description ?? "",
      Status: t.pending ? "Pending" : "",
    });
    const parts = splits.get(t.id);
    if (!parts?.length) return [row(t.category, t.amount_cents, t.note)];
    const sign = t.amount_cents < 0 ? -1 : 1;
    return parts.map((a) =>
      row(
        a.category,
        sign * a.amount_cents,
        [t.note, a.description].filter(Boolean).join(" · ") || null,
      ),
    );
  });
}

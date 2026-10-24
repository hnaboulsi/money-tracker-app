export function transactionDaySpending(
  rows: {
    amount_cents: number;
    spending_type?: string;
    refund_of?: string | null;
    pending?: boolean;
    stale?: boolean;
  }[],
) {
  return -rows
    .filter(
      (t) =>
        t.amount_cents < 0 &&
        !t.pending &&
        !t.stale &&
        !t.refund_of &&
        t.spending_type !== "transfer" &&
        t.spending_type !== "income",
    )
    .reduce((s, t) => s + t.amount_cents, 0);
}

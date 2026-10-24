type Entry = { date: string; transaction_id: string | null; amount_cents: number };
type Share = { purchase_id: string | null; owed_cents: number | null; repaid_cents: number | null };

// Use end-of-day balances. Never infer payment links from notes or the order
// of entries on the same day. A zero closes a period only if the remaining
// shares reconcile exactly and no linked activity crosses the boundary.
export function reconcileShares<T extends Share>(entries: Entry[], shares: T[], balance: number) {
  const daily = new Map<string, number>();
  for (const row of entries) daily.set(row.date, (daily.get(row.date) ?? 0) + row.amount_cents);
  let running = 0,
    through = "";
  for (const date of [...daily.keys()].sort()) {
    running += daily.get(date)!;
    if (!running) through = date;
  }
  const total = (rows: T[]) =>
    rows.reduce((n, r) => n + (r.owed_cents ?? 0) - (r.repaid_cents ?? 0), 0);
  const previous = new Set(
    entries.filter((e) => e.date <= through && e.transaction_id).map((e) => e.transaction_id),
  );
  const recent = shares.filter((s) => !previous.has(s.purchase_id));
  if (
    through &&
    running === balance &&
    total(recent) === balance &&
    recent.length < shares.length &&
    !entries.some((e) => e.date > through && previous.has(e.transaction_id))
  ) {
    return { open: recent, through, ambiguous: false };
  }
  return { open: shares, through: "", ambiguous: running !== balance || total(shares) > balance };
}

// Likely subscriptions: same merchant (first two words), steady amount (within 10% of the typical charge), billed once a month
// on about the same day (within 5 days; the 28th+ counts as month end), in 3 of the last 4 months, and still charging.
// Callers pass only purchases that count as spending (no card payments or transfers).
// Yearly plans are not detected: one charge a year is too little to go on.
export function recurring(
  rows: { date: string; memo: string; amount_cents: number }[],
  asOf: string,
) {
  const byMerchant = new Map<string, typeof rows>();
  for (const r of rows) {
    if (r.amount_cents >= 0) continue;
    const key = (r.memo.toUpperCase().match(/[A-Z]{2,}/g) ?? []).slice(0, 2).join(" ");
    if (key) byMerchant.set(key, [...(byMerchant.get(key) ?? []), r]);
  }
  const out = [];
  for (const [merchant, charges] of byMerchant) {
    const amounts = charges.map((c) => -c.amount_cents).sort((a, b) => a - b);
    const typical = amounts[Math.floor(amounts.length / 2)];
    const steady = charges.filter((c) => Math.abs(-c.amount_cents - typical) <= typical * 0.1);
    const months = new Set(steady.map((c) => c.date.slice(0, 7))).size;
    const recent = new Set(
      steady
        .filter((c) => Date.parse(asOf) - Date.parse(c.date) <= 122 * 864e5)
        .map((c) => c.date.slice(0, 7)),
    ).size;
    const last = steady
      .map((c) => c.date)
      .sort()
      .at(-1)!;
    const days = steady.map((c) => Math.min(Number(c.date.slice(8, 10)), 28));
    if (
      recent >= 3 &&
      steady.length === months &&
      Math.max(...days) - Math.min(...days) <= 5 &&
      Date.parse(asOf) - Date.parse(last) <= 45 * 864e5
    )
      out.push({
        merchant,
        memo: charges[0].memo,
        typical_cents: typical,
        months,
        last,
        yearly_cents: typical * 12,
      });
  }
  return out.sort((a, b) => b.yearly_cents - a.yearly_cents);
}

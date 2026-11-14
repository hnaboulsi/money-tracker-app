import { adjacentPeriod } from "./spending-overview";

// Previous/next targets for the Spending period arrows. A period is "YYYY-MM" or "YYYY"; nothing past `current` (same shape).
// Next is null at or after the current period; Previous from a future period lands on the current one, so you can always get back.
export function periodNav(period: string, current: string) {
  const cap = (p: string) => (p > current ? current : p);
  return {
    period: cap(period),
    previous: cap(adjacentPeriod(cap(period), -1)),
    next: cap(period) < current ? cap(adjacentPeriod(cap(period), 1)) : null,
  };
}

import { expect, it } from "vitest";
import { balanceTotal, compactDollars, knownBalance } from "./account-totals";

// Intl compact notation can give "$120.0" on the server and "$120" in the browser, which fails hydration, so the formatter must not depend on the runtime's ICU data.
it("formats compact dollars the same way everywhere", () => {
  expect(
    [0, 120, 999.4, 999.6, 1340, 1950, 125000, 999960, 2_500_000, -2500, -0.4].map(compactDollars),
  ).toEqual(["$0", "$120", "$999", "$1K", "$1.3K", "$2K", "$125K", "$1M", "$2.5M", "-$2.5K", "$0"]);
});

// A group whose only account has activity but no bank balance must not show a total of $0.
it("adds only known balances, and has no total when none is known", () => {
  const activity = { balance_cents: 400000, balance_source: "activity" };
  const unknown = { balance_cents: 0, balance_source: "unknown" };
  const partial = { balance_cents: 5000, balance_source: "bank", balance_complete: false };
  const bank = { balance_cents: 12000, balance_source: "bank", balance_complete: true };
  expect([activity, unknown, partial, bank].map(knownBalance)).toEqual([false, false, false, true]);
  expect(balanceTotal([activity])).toBeNull();
  expect(balanceTotal([activity, unknown, partial])).toBeNull();
  expect(balanceTotal([activity, bank, { ...bank, balance_cents: -2000 }])).toBe(10000);
  expect(balanceTotal([{ ...bank, balance_cents: 0 }])).toBe(0);
});

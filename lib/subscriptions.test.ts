import { describe, expect, it } from "vitest";
import { isCharge, matchWords, nextCharge, renewalLabel, renewals } from "./subscriptions";

describe("subscriptions", () => {
  it("finds charges by any of its words, ignoring case and refunds", () => {
    const words = matchWords(" Streambox, NIMBUS ,");
    expect(words).toEqual(["streambox", "nimbus"]);
    expect(
      isCharge(words, {
        memo: "STREAMBOX.COM SUBSCRIPTION",
        description: null,
        amount_cents: -1500,
      }),
    ).toBe(true);
    expect(isCharge(words, { memo: "Shop", description: "NIMBUS INC", amount_cents: -1500 })).toBe(
      true,
    );
    expect(
      isCharge(words, {
        memo: "STREAMBOX.COM SUBSCRIPTION",
        description: null,
        amount_cents: 1500,
      }),
    ).toBe(false);
    expect(isCharge([], { memo: "anything", description: null, amount_cents: -100 })).toBe(false);
  });

  it("puts the next charge one period after the last, clamped to the month's end", () => {
    expect(nextCharge("2026-10-18", "monthly")).toBe("2026-11-18");
    expect(nextCharge("2026-12-15", "monthly")).toBe("2027-01-15");
    expect(nextCharge("2026-01-31", "monthly")).toBe("2026-02-28");
    expect(nextCharge("2024-02-29", "yearly")).toBe("2025-02-28");
  });
});

it("does not treat transfers or income-classified outflows as subscription charges", () => {
  const t = { memo: "Nimbus Card payment", description: null, amount_cents: -1500 };
  expect(isCharge(["nimbus"], { ...t, spending_type: "transfer" })).toBe(false);
  expect(isCharge(["nimbus"], { ...t, spending_type: "income" })).toBe(false);
  expect(isCharge(["nimbus"], { ...t, spending_type: "expense" })).toBe(true);
});

describe("renewals", () => {
  const charge = (date: string, cents: number) => ({ date, amount_cents: -cents });
  const monthly = { amount_cents: 400, interval: "monthly" };
  const history = [
    charge("2026-11-12", 400),
    charge("2026-10-16", 2500),
    charge("2026-10-12", 400),
    charge("2026-09-23", 150000),
    charge("2026-09-12", 400),
    charge("2026-08-12", 400),
    charge("2026-07-25", 900),
    charge("2026-07-12", 200),
    charge("2026-06-12", 200),
    charge("2026-05-12", 200),
    charge("2025-10-06", 2500),
  ];

  it("keeps the old $2.00 price and the new $4.00 price after the price is updated, and renews from the last $4.00", () => {
    const kept = renewals(monthly, history);
    expect(kept.map((t) => -t.amount_cents)).toEqual([400, 400, 400, 400, 200, 200, 200]);
    expect(nextCharge(kept[0].date, "monthly")).toBe("2026-12-12");
  });

  it("counts the first charge at the new price before it has a neighbor", () => {
    const firstAtNewPrice = [
      charge("2026-08-12", 400),
      charge("2026-07-12", 200),
      charge("2026-06-12", 200),
    ];
    expect(renewals(monthly, firstAtNewPrice).map((t) => t.date)).toEqual([
      "2026-08-12",
      "2026-07-12",
      "2026-06-12",
    ]);
  });

  it("leaves out a one-off purchase from the same merchant, so it cannot move the renewal date", () => {
    const kept = renewals(monthly, [charge("2026-09-23", 150000), charge("2026-09-12", 400)]);
    expect(kept.map((t) => t.date)).toEqual(["2026-09-12"]);
    expect(nextCharge(kept[0].date, "monthly")).toBe("2026-10-12");
  });

  it("leaves a yearly repeat out of a monthly subscription, and keeps it for a yearly one", () => {
    const yearlyPair = [charge("2026-10-16", 2500), charge("2025-10-06", 2500)];
    expect(renewals(monthly, yearlyPair)).toEqual([]);
    expect(renewals({ amount_cents: 2500, interval: "yearly" }, yearlyPair)).toHaveLength(2);
  });

  it("keeps renewing from the last $2.00 charge until the price is updated to $4.00", () => {
    const kept = renewals({ amount_cents: 200, interval: "monthly" }, [
      charge("2026-08-12", 400),
      charge("2026-07-12", 200),
      charge("2026-06-12", 200),
    ]);
    expect(kept.map((t) => t.date)).toEqual(["2026-07-12", "2026-06-12"]);
    expect(nextCharge(kept[0].date, "monthly")).toBe("2026-08-12");
  });
});

it("a cancelled subscription says when its paid period ends instead of when it renews", () => {
  expect(renewalLabel({ cancelled: true, ended: false, next: "2026-12-05" }, "2026-11-27")).toBe(
    "Cancelled · ends Dec 5, 2026",
  );
  expect(renewalLabel({ cancelled: true, ended: true, next: "2026-11-01" }, "2026-11-27")).toBe(
    "Cancelled",
  );
  expect(renewalLabel({ cancelled: false, ended: false, next: "2026-12-05" }, "2026-11-27")).toBe(
    "Renews in 8 days",
  );
  expect(renewalLabel({ cancelled: false, ended: false, next: null }, "2026-11-27")).toBe(
    "No charges found yet",
  );
  expect(renewalLabel({ cancelled: false, ended: false, next: "2026-11-20" }, "2026-11-27")).toBe(
    "Renewal date passed",
  );
});

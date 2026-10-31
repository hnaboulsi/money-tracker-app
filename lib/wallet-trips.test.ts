import { describe, expect, it } from "vitest";
import { benefitLeft, creditGroups, creditState, walletOverview } from "./wallet";
import {
  cashByCard,
  creditPrice,
  creditUseCost,
  sharesByPerson,
  tripStatus,
  tripTotals,
} from "./trips";

const credit = (id: string, remaining_cents: number, expires_on: string | null = null) => ({
  id,
  remaining_cents,
  expires_on,
});
const use = (
  id: string,
  credit_id: string,
  amount_cents: number,
  used_on: string | null,
  flight_id: string | null = null,
  trip_id: string | null = null,
) => ({
  id,
  credit_id,
  amount_cents,
  used_on,
  created_at: "2026-01-01T00:00:00Z",
  flight_id,
  trip_id,
});

describe("wallet", () => {
  it("tells active, used and expired credit apart; the expiry day itself is still active", () => {
    expect(creditState(credit("a", 700, "2026-06-30"), "2026-06-30")).toBe("active");
    expect(creditState(credit("a", 700, "2026-06-29"), "2026-06-30")).toBe("expired");
    expect(creditState(credit("a", 0, "2026-06-29"), "2026-06-30")).toBe("used");
    expect(creditState(credit("a", 700), "2026-06-30")).toBe("active");
    expect(creditState({ ...credit("a", 700), expiry_status: "expired" }, "2026-06-30")).toBe(
      "expired",
    );
    expect(creditState({ ...credit("a", 700), expiry_status: "no_expiration" }, "2026-06-30")).toBe(
      "active",
    );
  });

  it("counts only active balances, lists what expires within 60 days soonest first, and shows the latest uses", () => {
    const w = walletOverview(
      [
        credit("a", 5000, "2026-08-01"),
        credit("b", 3000, "2026-07-05"),
        credit("c", 800, "2026-01-01"),
        credit("d", 200, "2027-03-01"),
      ],
      [
        use("u1", "a", 3500, "2026-06-01"),
        use("u2", "a", 200, null),
        use("u3", "b", 75, "2026-06-20"),
      ],
      "2026-06-30",
    );
    expect(w.available_cents).toBe(8200);
    expect(w.at_risk_cents).toBe(8200);
    expect(
      walletOverview(
        [
          credit("x", 400, null),
          { ...credit("y", 600, "2027-01-01"), expiry_status: "no_expiration" },
        ],
        [],
        "2026-06-30",
      ).at_risk_cents,
    ).toBe(0);
    expect(w.expiring.map((c) => c.id)).toEqual(["b", "a"]);
    expect(w.recent.map((u) => u.id)).toEqual(["u3", "u1", "u2"]);
  });

  it("groups usable credit by issuer, keeps unknown expiry unknown, and leaves expired and used credit out", () => {
    const c = (
      id: string,
      issuer: string,
      remaining_cents: number,
      expires_on: string | null,
      type = "travel",
    ) => ({ id, issuer, type, remaining_cents, expires_on });
    const all = [
      c("annual", "Travel Portal", 5000, "2027-03-15"),
      c("match", "Travel Portal", 1200, null),
      c("delta", "Delta", 18000, "2027-02-10"),
      c("alaska", "Alaska", 700, null),
      c("united", "United", 4000, "2024-05-01"),
      c("old", "Travel Portal", 0, null),
    ];
    const active = all.filter((x) => creditState(x, "2026-06-30") === "active");
    const g = creditGroups(active);
    expect(g.map((x) => [x.issuer, x.remaining_cents, x.expires_on, x.unknown_expiry])).toEqual([
      ["Delta", 18000, "2027-02-10", 0],
      ["Travel Portal", 6200, "2027-03-15", 1],
      ["Alaska", 700, null, 1],
    ]);
    expect(g[1].credits.map((x) => x.id)).toEqual(["annual", "match"]);
    expect(g.reduce((s, x) => s + x.remaining_cents, 0)).toBe(24900);
  });

  it("puts the soonest expiry first even when a larger balance expires later or never", () => {
    const c = (
      id: string,
      issuer: string,
      remaining_cents: number,
      expires_on: string | null,
      expiry_status = "unknown",
    ) => ({ id, issuer, type: "gift_card", remaining_cents, expires_on, expiry_status });
    const g = creditGroups([
      c("big", "Big Store", 40000, null, "no_expiration"),
      c("late", "Late", 25000, "2027-08-01"),
      c("soon", "Soon", 400, "2026-09-15"),
      c("unknown", "Unknown", 800, null),
    ]);
    expect(g.map((x) => x.key)).toEqual([
      "gift_card:soon",
      "gift_card:late",
      "gift_card:big store",
      "gift_card:unknown",
    ]);
  });

  it("excludes explicitly expired credit without inventing an expiration date", () => {
    const items = [
      { ...credit("expired", 600), expiry_status: "expired" },
      { ...credit("never", 700), expiry_status: "no_expiration" },
    ];
    expect(walletOverview(items, [], "2026-06-30").available_cents).toBe(700);
    const groups = creditGroups(
      items
        .map((c) => ({ ...c, issuer: "Issuer", type: "travel" }))
        .filter((c) => creditState(c, "2026-06-30") === "active"),
    );
    expect(groups[0].unknown_expiry).toBe(0);
  });

  it("resets a card benefit each period and never shows less than zero left", () => {
    const b = { id: "b", amount_cents: 2000, period: "monthly", resets: "calendar" };
    const uses = [
      { credit_id: "b", date: "2026-05-31", amount_cents: 2000 },
      { credit_id: "b", date: "2026-06-03", amount_cents: 1200 },
      { credit_id: "b", date: "2026-06-20", amount_cents: 1100 },
    ];
    expect(benefitLeft(b, uses, null, "2026-06-30")).toEqual({
      start: "2026-06-01",
      next: "2026-07-01",
      used_cents: 2300,
      left_cents: 0,
    });
    expect(benefitLeft(b, uses, null, "2026-07-01").left_cents).toBe(2000);
  });
});

describe("trips", () => {
  const trip = {
    id: "t",
    starts_on: "2026-07-10",
    ends_on: "2026-07-17",
    cancelled: false,
    transaction_ids: ["hotel"],
  };
  const flight = (id: string, transaction_ids: string[], extra = {}) => ({
    id,
    status: "flown",
    transaction_ids,
    cash_cents: 30000,
    extras_cents: 0,
    points: null,
    program: "",
    ...extra,
  });
  const txn = (
    id: string,
    amount_cents: number,
    refund_of: string | null = null,
    refund_kind: string | null = null,
    stale = false,
    pending = false,
  ) => ({ id, amount_cents, refund_of, refund_kind, stale, pending });

  it("does not let another trip's pending transactions change this trip's confidence", () => {
    const result = tripTotals(
      trip,
      [],
      [],
      [],
      [
        txn("hotel", -10000),
        txn("other-trip", -5000, null, null, false, true),
        txn("other-refund", 1000, "other-trip", null, false, true),
      ],
      [],
    );
    expect(result).toMatchObject({ cash_cents: 10000, pending: 0, missing: 0 });
    expect(
      tripTotals(
        trip,
        [],
        [],
        [],
        [txn("hotel", -10000), txn("own-refund", 1000, "hotel", null, false, true)],
        [],
      ).pending,
    ).toBe(1);
  });

  it("excludes a cancelled flight use even when it also points to the trip", () => {
    const result = tripTotals(
      trip,
      [flight("old", [], { status: "cancelled" }), flight("new", [])],
      [],
      [
        use("u1", "old-credit", 10000, null, "old", trip.id),
        use("u2", "new-credit", 10000, null, "new", trip.id),
      ],
      [],
      [],
    );
    expect(result.credits_cents).toBe(10000);
  });
  it("counts forgiven shares as the owner's cost while retaining actual repayments", () => {
    const ious = [
      { transaction_id: "hotel", amount_cents: 5000, payment_id: null, pledge: false },
      { transaction_id: "hotel", amount_cents: -2000, payment_id: "pay", pledge: false },
      { transaction_id: "hotel", amount_cents: -3000, payment_id: null, pledge: false },
    ];
    expect(tripTotals(trip, [], [], [], [txn("hotel", -10000)], ious)).toMatchObject({
      others_cents: 2000,
      out_of_pocket_cents: 8000,
    });
    expect(sharesByPerson(ious.map((i) => ({ ...i, people: { name: "Theo" } })))).toEqual([
      ["Theo", { owed: 2000, repaid: 2000 }],
    ]);
  });

  it("dates decide upcoming or completed unless cancelled", () => {
    expect(tripStatus(trip, "2026-07-17")).toBe("upcoming");
    expect(tripStatus(trip, "2026-07-18")).toBe("completed");
    expect(tripStatus({ ...trip, cancelled: true }, "2026-01-01")).toBe("cancelled");
  });

  it("counts a charge shared by two flights once and nets merchant refunds", () => {
    const flights = [flight("f1", ["air"]), flight("f2", ["air"])];
    const charges = [
      txn("air", -80000),
      txn("hotel", -100000),
      txn("ref", 15000, "hotel", "refund"),
    ];
    const r = tripTotals(trip, flights, [], [], charges, []);
    expect(
      tripTotals({ ...trip, transaction_ids: ["hotel", "air"] }, flights, [], [], charges, []),
    ).toEqual(r);
    expect(r.cash_cents).toBe(165000);
    expect(r.out_of_pocket_cents).toBe(165000);
    expect(r.unverified_cents).toBe(0);
  });

  it("subtracts what others owe or reimbursed once per purchase, not both", () => {
    const r = tripTotals(
      trip,
      [],
      [],
      [],
      [txn("hotel", -100000), txn("pay", 50000, "hotel", "reimbursement")],
      [
        { transaction_id: "hotel", amount_cents: 50000, payment_id: null, pledge: false },
        { transaction_id: "hotel", amount_cents: -50000, payment_id: "pay", pledge: false },
        { transaction_id: "hotel", amount_cents: 10000, payment_id: null, pledge: true },
      ],
    );
    expect(r.cash_cents).toBe(100000);
    expect(r.others_cents).toBe(50000);
    expect(r.out_of_pocket_cents).toBe(50000);
  });

  it("does not count a trip-attached reimbursement as both a negative charge and an IOU share", () => {
    const r = tripTotals(
      { ...trip, transaction_ids: ["hotel", "pay"] },
      [],
      [],
      [],
      [txn("hotel", -10000), txn("pay", 4000, "hotel", "reimbursement")],
      [{ transaction_id: "hotel", amount_cents: 4000, payment_id: null, pledge: false }],
    );
    expect(r).toMatchObject({
      cash_cents: 10000,
      others_cents: null,
      out_of_pocket_cents: null,
      out_of_pocket_min_cents: 2000,
      out_of_pocket_max_cents: 6000,
      posted: 1,
    });
  });

  it("knows a share repaid by another payment is not the same money as a reimbursement on the charge", () => {
    // Theo's $6 IOU was repaid by a settle-up payment (not linked here); Priya's $6 payment is linked as a reimbursement
    const r = tripTotals(
      trip,
      [],
      [],
      [],
      [txn("hotel", -3000), txn("priya", 600, "hotel", "reimbursement")],
      [
        { transaction_id: "hotel", amount_cents: 600, payment_id: null, pledge: false },
        { transaction_id: "hotel", amount_cents: -600, payment_id: "settle-up", pledge: false },
      ],
    );
    expect(r).toMatchObject({ others_cents: 1200, out_of_pocket_cents: 1800 });
    const cash = tripTotals(
      trip,
      [],
      [],
      [],
      [txn("hotel", -3000), txn("priya", 600, "hotel", "reimbursement")],
      [
        { transaction_id: "hotel", amount_cents: 600, payment_id: null, pledge: false },
        {
          transaction_id: "hotel",
          amount_cents: -600,
          payment_id: null,
          pledge: false,
          cash: true,
        },
      ],
    );
    expect(cash).toMatchObject({ others_cents: 1200 });
  });

  it("does not assume an unlinked reimbursement is from the person who owes a share", () => {
    const r = tripTotals(
      trip,
      [],
      [],
      [],
      [txn("hotel", -10000), txn("owen", 2000, "hotel", "reimbursement")],
      [{ transaction_id: "hotel", amount_cents: 3000, payment_id: null, pledge: false }],
    );
    expect(r).toMatchObject({
      out_of_pocket_cents: null,
      out_of_pocket_min_cents: 5000,
      out_of_pocket_max_cents: 7000,
    });
  });

  it("counts partial repayments and unpaid shares once against linked reimbursements", () => {
    const r = tripTotals(
      trip,
      [],
      [],
      [],
      [txn("hotel", -10000), txn("partial", 2000, "hotel", "reimbursement")],
      [
        { transaction_id: "hotel", amount_cents: 6000, payment_id: null, pledge: false },
        { transaction_id: "hotel", amount_cents: -2000, payment_id: "partial", pledge: false },
        { transaction_id: "hotel", amount_cents: 1500, payment_id: null, pledge: false },
      ],
    );
    expect(r).toMatchObject({ cash_cents: 10000, others_cents: 7500, out_of_pocket_cents: 2500 });
  });

  it("keeps credits and points beside cash, counts a credit use tied to both a flight and the trip once, and flags unlinked amounts", () => {
    const uses = [
      use("u1", "c", 12000, null, "f1", "t"),
      use("u2", "c", 6000, null, null, "t"),
      use("u3", "c", 7000, null, "other-flight"),
    ];
    const r = tripTotals(
      trip,
      [flight("f1", [], { points: 40000, program: "SkyMiles" })],
      [{ id: "i", transaction_id: null, cash_cents: 8000, points: 15000, program: "SkyMiles" }],
      uses,
      [txn("hotel", -100000)],
      [],
    );
    expect(r.cash_cents).toBe(100000);
    expect(r.credits_cents).toBe(18000);
    expect(r.points).toEqual({ SkyMiles: 55000 });
    expect(r.unverified_cents).toBe(38000);
  });

  it("counts a credit once when it paid for a cancelled booking and then its rebooking", () => {
    const uses = [
      use("u1", "bought", 10000, null, "old"),
      use("u2", "restored", 10000, null, "new"),
    ];
    const r = tripTotals(
      trip,
      [flight("old", [], { status: "cancelled" }), flight("new", [])],
      [],
      uses,
      [],
      [],
    );
    expect(r.credits_cents).toBe(10000);
    expect(r.credit_uses.map((u) => u.id)).toEqual(["u2"]);
  });

  it("leaves a cancelled booking's points and typed cash out", () => {
    const r = tripTotals(
      trip,
      [
        flight("f1", [], { points: 40000, program: "SkyMiles", status: "cancelled" }),
        flight("f2", [], { points: 35000, program: "SkyMiles", cash_cents: 0 }),
      ],
      [],
      [],
      [],
      [],
    );
    expect(r.points).toEqual({ SkyMiles: 35000 });
    expect(r.unverified_cents).toBe(0);
  });

  it("keeps pending holds and their IOU shares out until posting, without calling them missing", () => {
    const hold = txn("hotel", -50000, null, null, false, true);
    const ious = [
      { transaction_id: "hotel", amount_cents: 20000, payment_id: null, pledge: false },
    ];
    const pending = tripTotals(trip, [], [], [], [hold], ious);
    expect(pending).toMatchObject({
      cash_cents: 0,
      others_cents: 0,
      out_of_pocket_cents: 0,
      pending: 1,
      missing: 0,
    });
    expect(tripTotals(trip, [], [], [], [{ ...hold, pending: false }], ious)).toMatchObject({
      cash_cents: 50000,
      others_cents: 20000,
      out_of_pocket_cents: 30000,
      pending: 0,
      posted: 1,
    });
  });

  it("deducts refunds and reimbursements only after they post", () => {
    const charge = txn("hotel", -50000);
    const refund = txn("refund", 10000, "hotel", "refund", false, true);
    const reimbursement = txn("repay", 5000, "hotel", "reimbursement", false, true);
    expect(tripTotals(trip, [], [], [], [charge, refund, reimbursement], [])).toMatchObject({
      cash_cents: 50000,
      out_of_pocket_cents: 50000,
      pending: 2,
    });
    expect(
      tripTotals(
        trip,
        [],
        [],
        [],
        [charge, { ...refund, pending: false }, { ...reimbursement, pending: false }],
        [],
      ),
    ).toMatchObject({ cash_cents: 40000, out_of_pocket_cents: 35000, pending: 0 });
  });

  it("ignores stale rows and reports linked ids it could not find", () => {
    const r = tripTotals(trip, [], [], [], [txn("hotel", -100000, null, null, true)], []);
    expect(r.cash_cents).toBe(0);
    expect(r.missing).toBe(1);
  });
});

describe("trip breakdowns", () => {
  const tx = (id: string, amount_cents: number, card: string, date = "2026-05-04", extra = {}) => ({
    id,
    amount_cents,
    refund_of: null,
    refund_kind: null,
    stale: false,
    pending: false,
    date,
    accounts: { name: card },
    ...extra,
  });
  const txns = [
    tx("a", -6000, "Travel Card"),
    tx("b", -2500, "Dining Card", "2026-05-05"),
    tx("r", 1500, "Travel Card", "2026-05-06", { refund_of: "a", refund_kind: "refund" }),
    tx("k", 3000, "Checking", "2026-05-07", { refund_of: "a", refund_kind: "reimbursement" }),
    tx("p", -900, "Dining Card", "2026-05-05", { pending: true }),
  ];
  it("splits cash by card the way tripTotals counts it", () => {
    expect(cashByCard(["a", "b", "p"], txns)).toEqual([
      ["Travel Card", 4500],
      ["Dining Card", 2500],
    ]);
  });
  it("totals each person's share and repayments", () => {
    const iou = (amount_cents: number, extra = {}) => ({
      transaction_id: "a",
      amount_cents,
      payment_id: null,
      pledge: false,
      people: { name: "Maya" },
      ...extra,
    });
    expect(
      sharesByPerson([
        iou(3000),
        iou(-1200, { payment_id: "k" }),
        iou(-800, { cash: true }),
        iou(900, { pledge: true }),
      ]),
    ).toEqual([["Maya", { owed: 3000, repaid: 2000 }]]);
  });
  it("prices a credit use by what the credit cost", () => {
    expect(creditUseCost(8000, { cost_cents: 6000, amount_cents: 8000 })).toBe(6000);
    expect(creditUseCost(4000, { cost_cents: 6000, amount_cents: 8000 })).toBe(3000);
    expect(creditUseCost(4000, { cost_cents: null, amount_cents: 8000 })).toBeNull();
  });
  it("prices a credit given back for a cancelled booking like the one it replaced", () => {
    const bought = {
      id: "bought",
      owner: "Maya",
      cost_cents: 6000,
      amount_cents: 8000,
      from_flight_id: null,
    };
    const restored = {
      id: "back",
      owner: "Delta",
      cost_cents: null,
      amount_cents: 8000,
      from_flight_id: "cancelled",
    };
    const uses = [
      { id: "u1", credit_id: "bought", flight_id: "cancelled", trip_id: null, amount_cents: 8000 },
    ];
    expect(creditPrice(restored, [bought, restored], uses)).toMatchObject({
      cost_cents: 6000,
      owner: "Maya",
    });
    expect(
      creditPrice({ ...restored, from_flight_id: "elsewhere" }, [bought, restored], uses),
    ).toBeUndefined();
    const loop = { ...restored, id: "loop", from_flight_id: "f" };
    expect(
      creditPrice(
        loop,
        [loop],
        [{ id: "u2", credit_id: "loop", flight_id: "f", trip_id: null, amount_cents: 8000 }],
      ),
    ).toBeUndefined();
  });
});

it("does not invent a restored-credit price from the first of several prior credits", () => {
  const a = { id: "a", owner: "A", cost_cents: 3000, amount_cents: 4000, from_flight_id: null };
  const b = { id: "b", owner: "B", cost_cents: 4000, amount_cents: 4000, from_flight_id: null };
  const restored = {
    id: "r",
    owner: "A",
    cost_cents: null,
    amount_cents: 8000,
    from_flight_id: "cancelled",
  };
  const uses = [a, b].map((c) => ({
    id: c.id,
    credit_id: c.id,
    flight_id: "cancelled",
    trip_id: null,
    amount_cents: 4000,
  }));
  expect(creditPrice(restored, [a, b, restored], uses)).toBeUndefined();
  expect(creditPrice(restored, [a, b, restored], uses.toReversed())).toBeUndefined();
});

it("separates third-party booking value, own share, and actual account cash", () => {
  const trip = {
    id: "trip",
    starts_on: null,
    ends_on: null,
    cancelled: false,
    transaction_ids: ["hotel"],
  };
  const txns = [
    {
      id: "hotel",
      amount_cents: -30000,
      refund_of: null,
      refund_kind: null,
      stale: false,
      pending: false,
      externally_paid: true,
    },
  ];
  const ious = [
    {
      person_id: "friend",
      transaction_id: "hotel",
      amount_cents: 15000,
      payment_id: null,
      pledge: false,
    },
    {
      person_id: "payer",
      transaction_id: "hotel",
      amount_cents: -30000,
      payment_id: null,
      pledge: false,
    },
  ];
  const totals = tripTotals(trip, [], [], [], txns, ious);
  expect(totals.cash_cents).toBe(0);
  expect(totals.paid_by_others_cents).toBe(30000);
  expect(totals.out_of_pocket_cents).toBe(15000);
  expect(
    cashByCard(
      ["hotel"],
      txns.map((t) => ({ ...t, date: "2026-06-01", accounts: { name: "External" } })),
    ),
  ).toEqual([]);
});

it("keeps the friend's share of the full hotel price independent of owner's credits", () => {
  const trip = {
    id: "trip",
    starts_on: null,
    ends_on: null,
    cancelled: false,
    transaction_ids: ["hotel"],
  };
  const totals = tripTotals(
    trip,
    [],
    [],
    [{ id: "credits", flight_id: null, trip_id: "trip", amount_cents: 4000 }],
    [
      {
        id: "hotel",
        amount_cents: -15000,
        refund_of: null,
        refund_kind: null,
        stale: false,
        pending: false,
      },
    ],
    [
      {
        person_id: "friend",
        transaction_id: "hotel",
        amount_cents: 10000,
        payment_id: null,
        pledge: false,
      },
    ],
  );
  expect(totals.cash_cents).toBe(15000);
  expect(totals.credits_cents).toBe(4000);
  expect(totals.out_of_pocket_cents).toBe(5000);
});

it("includes outgoing repayments in trip cash without charging the hotel again", () => {
  const trip = {
    id: "trip",
    starts_on: null,
    ends_on: null,
    cancelled: false,
    transaction_ids: ["hotel"],
  };
  const txns = [
    {
      id: "hotel",
      amount_cents: -30000,
      refund_of: null,
      refund_kind: null,
      stale: false,
      pending: false,
      externally_paid: true,
    },
  ];
  const ious = [
    {
      person_id: "payer",
      transaction_id: "hotel",
      amount_cents: -30000,
      payment_id: null,
      pledge: false,
    },
    {
      person_id: "payer",
      transaction_id: "bank-payment",
      amount_cents: 30000,
      payment_id: null,
      pledge: false,
      is_settlement: true,
      settlement_for: "hotel",
    },
    {
      person_id: "friend",
      transaction_id: "hotel",
      amount_cents: 15000,
      payment_id: null,
      pledge: false,
    },
  ];
  const totals = tripTotals(trip, [], [], [], txns, ious);
  expect(totals.cash_cents).toBe(30000);
  expect(totals.settled_cents).toBe(30000);
  expect(totals.out_of_pocket_cents).toBe(15000);
  const bank = {
    id: "bank-payment",
    amount_cents: -30000,
    refund_of: null,
    refund_kind: null,
    stale: false,
    pending: false,
    date: "2026-06-02",
    accounts: { name: "Bank" },
  };
  const linked = { ...trip, transaction_ids: ["hotel", "bank-payment"] };
  expect(tripTotals(linked, [], [], [], [...txns, bank], ious)).toMatchObject({
    cash_cents: 30000,
    booking_cents: 30000,
    out_of_pocket_cents: 15000,
  });
  expect(
    cashByCard(
      linked.transaction_ids,
      [{ ...txns[0], date: "2026-06-01", accounts: { name: "Other" } }, bank],
      ious,
    ),
  ).toEqual([["Bank", 30000]]);
  const mixed = { ...bank, amount_cents: -42000 };
  const secondTripShare = { ...ious[1], amount_cents: 10000, settlement_for: "another-hotel" };
  expect(
    tripTotals(linked, [], [], [], [...txns, mixed], [...ious, secondTripShare]),
  ).toMatchObject({
    cash_cents: 32000,
    booking_cents: 32000,
    out_of_pocket_cents: 17000,
  });
});

it("counts only what I owe the payer when someone else paid a charge, before and after I pay them back", () => {
  const trip = {
    id: "trip",
    starts_on: null,
    ends_on: null,
    cancelled: false,
    transaction_ids: ["hotel"],
  };
  const txns = [
    {
      id: "hotel",
      amount_cents: -24000,
      refund_of: null,
      refund_kind: null,
      stale: false,
      pending: false,
      externally_paid: true,
    },
  ];
  const owe = {
    person_id: "payer",
    transaction_id: "hotel",
    amount_cents: -12000,
    payment_id: null,
    pledge: false,
  };
  expect(tripTotals(trip, [], [], [], txns, [owe]).out_of_pocket_cents).toBe(12000);
  expect(tripTotals(trip, [], [], [], txns, []).out_of_pocket_cents).toBe(24000);
  const settle = {
    person_id: "payer",
    transaction_id: "bank",
    amount_cents: 12000,
    payment_id: null,
    pledge: false,
    is_settlement: true,
    settlement_for: "hotel",
  };
  expect(tripTotals(trip, [], [], [], txns, [owe, settle]).out_of_pocket_cents).toBe(12000);
  const people = (x: object) =>
    ({ ...x, people: { name: "Maya" } }) as Parameters<typeof sharesByPerson>[0][number];
  expect(sharesByPerson([people(owe), people(settle)])).toEqual([
    ["Maya", { owed: -12000, repaid: 12000 }],
  ]);
});

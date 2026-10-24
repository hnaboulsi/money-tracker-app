import { expect, test } from "vitest";
import {
  activityLabel,
  allocate,
  breakdown,
  loadBreakdown,
  paymentsToMatch,
  suggestPerson,
} from "./reimburse";
import type { Db } from "./supabase";

const subs = [{ amount_cents: -3000 }, { amount_cents: -3000 }];
const maya = (
  repaid: number,
  status = repaid >= 3000 ? "paid" : repaid ? "partial" : "unpaid",
) => ({ person: "Maya", owed_cents: 3000, repaid_cents: repaid, status });

test("a friend's shared subscriptions: projected $0, actual $45 so far", () => {
  const b = breakdown({
    purchases: subs,
    refunds: [{ amount_cents: 1500, refund_kind: "credit" }],
    followups: [{ expected_cents: 1500, received_cents: 0, closed: false }],
    owed: [maya(0)],
  });
  expect(b).toMatchObject({
    original: 6000,
    credits: 1500,
    expected: 1500,
    owed_open: 3000,
    reimbursed: 0,
    actual: 4500,
    projected: 0,
  });
});

test("partial repayment lowers actual cost and what is still owed", () => {
  const b = breakdown({ purchases: subs, refunds: [], followups: [], owed: [maya(750)] });
  expect(b).toMatchObject({ reimbursed: 750, owed_open: 2250, actual: 5250, projected: 3000 });
  expect(b.people[0]).toMatchObject({ status: "partial", open_cents: 2250 });
});

test("a received expected credit is counted once: in credits, not still expected", () => {
  const b = breakdown({
    purchases: subs,
    refunds: [{ amount_cents: 900, refund_kind: null }],
    followups: [{ expected_cents: 1500, received_cents: 900, closed: false }],
    owed: [],
  });
  expect(b).toMatchObject({ credits: 900, expected: 600, actual: 5100, projected: 4500 });
});

test("an older reimbursement may overlap an IOU but does not settle it without evidence", () => {
  const b = breakdown({
    purchases: subs,
    refunds: [{ amount_cents: 3000, refund_kind: "reimbursement" }],
    followups: [],
    owed: [maya(0)],
  });
  expect(b).toMatchObject({
    reimbursed: 3000,
    owed_open: 3000,
    possible_overlap: 3000,
    actual: 3000,
    projected: null,
    projected_min: 0,
    projected_max: 3000,
  });
  expect(b.people[0]).toMatchObject({ status: "unpaid", open_cents: 3000 });
});

test("a reimbursement on another purchase cannot overlap an IOU", () => {
  const b = breakdown({
    purchases: subs,
    refunds: [{ amount_cents: 3000, refund_kind: "reimbursement", refund_of: "first" }],
    followups: [],
    owed: [{ ...maya(0), purchase_id: "second" }],
  });
  expect(b).toMatchObject({
    reimbursed: 3000,
    owed_open: 3000,
    possible_overlap: 0,
    actual: 3000,
    projected: 0,
    projected_min: 0,
    projected_max: 0,
  });
});

test("partially overlapping reimbursements are limited by open IOUs per purchase", () => {
  const b = breakdown({
    purchases: subs,
    refunds: [
      { amount_cents: 1350, refund_kind: "reimbursement", refund_of: "first" },
      { amount_cents: 7500, refund_kind: "reimbursement", refund_of: "second" },
    ],
    followups: [],
    owed: [{ ...maya(750), purchase_id: "first" }],
  });
  expect(b).toMatchObject({ owed_open: 2250, possible_overlap: 1350 });
  expect(b.projected_max - b.projected_min).toBe(1350);
});

test("a deposit's linked money back is separate from what someone owes on the same purchase", async () => {
  const load = (repaid_cents: number, status: string) => {
    const tables: Record<string, unknown[]> = {
      reimbursement_links: [{ amount_cents: 1500, purchase_id: "p" }],
      iou_status: [{ person: "Maya", purchase_id: "p", owed_cents: 1500, repaid_cents, status }],
    };
    const db = {
      from(table: string) {
        let data = tables[table] ?? [];
        const q = {
          select(s: string) {
            if (table === "transactions" && s === "amount_cents") data = [{ amount_cents: -3000 }];
            return q;
          },
          in: () => q,
          lt: () => q,
          eq: () => q,
          then: (ok: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok),
        };
        return q;
      },
    } as unknown as Db;
    return loadBreakdown(db, ["p"]);
  };
  expect(await load(0, "unpaid")).toMatchObject({
    reimbursed: 1500,
    owed_open: 1500,
    possible_overlap: 0,
    actual: 1500,
    projected: 0,
  });
  expect(await load(1500, "paid")).toMatchObject({
    reimbursed: 3000,
    owed_open: 0,
    possible_overlap: 0,
    actual: 0,
    projected: 0,
  });
});

test("a person settled to zero is not still owed", () => {
  expect(
    breakdown({ purchases: subs, refunds: [], followups: [], owed: [maya(0, "paid")] }).owed_open,
  ).toBe(0);
});

test("allocate fills the oldest purchase first and stops at what is open", () => {
  expect(
    allocate(1500, [
      { purchase_id: "a", open_cents: 500 },
      { purchase_id: "b", open_cents: 1000 },
      { purchase_id: "c", open_cents: 700 },
    ]),
  ).toEqual([
    { purchase_id: "a", amount_cents: 500 },
    { purchase_id: "b", amount_cents: 1000 },
  ]);
  expect(
    allocate(300, [
      { purchase_id: "a", open_cents: 0 },
      { purchase_id: "b", open_cents: 1000 },
    ]),
  ).toEqual([{ purchase_id: "b", amount_cents: 300 }]);
});

test("suggestPerson prefers a name in the bank text, then an exact open amount", () => {
  const open = [
    { person: "Maya", open_cents: 2000 },
    { person: "Theo", open_cents: 1500 },
  ];
  expect(
    suggestPerson({ memo: "ZELLE FROM THEO M", description: null, amount_cents: 2000 }, open),
  ).toBe("Theo");
  expect(
    suggestPerson({ memo: "Zelle payment", description: null, amount_cents: 2000 }, open),
  ).toBe("Maya");
  expect(
    suggestPerson({ memo: "Zelle payment", description: null, amount_cents: 999 }, open),
  ).toBeNull();
});

test("a play with one IOU per purchase shows one line per person", () => {
  const b = breakdown({
    purchases: subs,
    refunds: [],
    followups: [],
    owed: [
      { person: "Maya", owed_cents: 1500, repaid_cents: 0, status: "unpaid" },
      { person: "Maya", owed_cents: 1500, repaid_cents: 1500, status: "paid" },
    ],
  });
  expect(b.people).toEqual([
    { person: "Maya", owed_cents: 3000, repaid_cents: 1500, status: "partial", open_cents: 1500 },
  ]);
  expect(b.owed_open).toBe(1500);
});

test("activityLabel names each kind of IOU row", () => {
  const row = {
    amount_cents: 1000,
    memo: "Streaming plan",
    payment_id: null,
    cash: false,
    pledge: false,
    transaction_id: "p",
  };
  expect(activityLabel(row)).toBe("New IOU");
  expect(activityLabel({ ...row, amount_cents: -1000, payment_id: "z" })).toBe("Repaid");
  expect(activityLabel({ ...row, amount_cents: -1000, cash: true })).toBe("Repaid in cash");
  expect(
    activityLabel({ ...row, amount_cents: -4000, memo: "Settled up", transaction_id: null }),
  ).toBe("Settled up");
  expect(activityLabel({ ...row, amount_cents: -500, memo: "paid me back" })).toBe("Adjustment");
  expect(activityLabel({ ...row, pledge: true })).toBe("Pledge");
});

test("outgoing settlement is paid rather than a new amount someone owes", () => {
  expect(
    activityLabel({
      is_settlement: true,
      amount_cents: 3000,
      memo: "Paid",
      payment_id: null,
      cash: false,
      pledge: false,
      transaction_id: "payment",
    }),
  ).toBe("Paid");
});

test("the 50 suggestions start after fully allocated payments, including later pages", async () => {
  const transactions = Array.from({ length: 1052 }, (_, i) => ({
    id: String(i),
    memo: "Zelle",
    amount_cents: 100,
  }));
  const ious = transactions
    .slice(0, 1002)
    .map(({ id }) => ({ payment_id: id, amount_cents: id === "1001" ? -25 : -100 }));
  const db = {
    from(table: string) {
      const rows = table === "transactions" ? transactions : table === "ious" ? ious : [];
      const page = (f: number, t: number) =>
        Promise.resolve({ data: rows.slice(f, t + 1), error: null });
      const query: object = new Proxy(
        {},
        {
          get: (_, key) =>
            key === "range" ? page : key === "limit" ? (n: number) => page(0, n - 1) : () => query,
        },
      );
      return query;
    },
  } as unknown as import("./supabase").Db;
  const matches = await paymentsToMatch(db);
  expect(matches).toHaveLength(50);
  expect(matches[0]).toMatchObject({ id: "1001", unused_cents: 75 });
  expect(matches.at(-1)?.id).toBe("1050");
});

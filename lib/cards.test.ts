import { describe, expect, it } from "vitest";
import { cardValue, FEE_CATEGORY, loadCardCredits } from "./cards";
import type { Db } from "./supabase";

const card = {
  name: "Travel Card",
  account_id: "tc",
  open_date: "2026-01-01",
  bonus_on: null,
  bonus_min_spend_cents: null,
  bonus_deadline: null,
};
const t = (o: Partial<Parameters<typeof cardValue>[1][number]>) => ({
  account_id: "tc",
  amount_cents: 0,
  category: null,
  refund_kind: null,
  tags: null,
  spending_type: null,
  date: "2026-02-01",
  ...o,
});

describe("cardValue", () => {
  it("nets the fee bucket on the card and tagged rows elsewhere, and adds statement and travel credits", () => {
    const v = cardValue(
      card,
      [
        t({ amount_cents: -25000, category: FEE_CATEGORY }),
        t({
          account_id: "checking",
          amount_cents: 9000,
          category: FEE_CATEGORY,
          tags: ["Travel Card"],
        }),
        t({ account_id: "checking", amount_cents: 5000, category: FEE_CATEGORY }), // another card's perk, untagged
        t({ amount_cents: 8000, refund_kind: "credit" }),
        t({ account_id: "other", amount_cents: 6000, refund_kind: "credit" }),
        t({ amount_cents: 6000, refund_kind: "credit", category: FEE_CATEGORY }), // flipped credit: counted as money, not as a credit used
      ],
      20000,
    );
    expect(v).toEqual({
      net_cost_cents: 10000,
      credits_cents: 28000,
      spent_cents: null,
      fee_missing_cents: 0,
    });
  });

  it("tracks minimum spend only until the bonus arrives", () => {
    const earning = { ...card, bonus_min_spend_cents: 300000, bonus_deadline: "2026-04-01" };
    const rows = [
      t({ amount_cents: -150000 }),
      t({ amount_cents: -5000, spending_type: "transfer" }),
      t({ amount_cents: -9000, date: "2026-05-01" }),
      t({ amount_cents: -1000, date: "2025-12-31" }),
    ];
    expect(cardValue(earning, rows, 0).spent_cents).toBe(150000);
    expect(cardValue({ ...earning, bonus_on: "2026-03-01" }, rows, 0).spent_cents).toBeNull();
  });
});

it("keeps value evidence apart from bonus purchases so an annual fee is counted once", () => {
  const earning = { ...card, bonus_min_spend_cents: 300000, bonus_deadline: "2026-04-01" };
  const fee = t({ amount_cents: -25000, category: FEE_CATEGORY });
  const purchase = t({ amount_cents: -10000 });
  expect(cardValue(earning, [fee], 0, [fee, purchase])).toEqual({
    net_cost_cents: 25000,
    credits_cents: 0,
    spent_cents: 10000,
    fee_missing_cents: 0,
  });
});

it("a stored annual fee with no fee charge in 13 months is flagged as missing", () => {
  const card = {
    name: "Dining Card",
    account_id: "dc",
    open_date: "2023-01-01",
    annual_fee_cents: 15000,
    closed_on: null,
    bonus_on: null,
    bonus_min_spend_cents: null,
    bonus_deadline: null,
  };
  expect(cardValue(card, [], 0, [], "2026-11-20").fee_missing_cents).toBe(15000);
  const fee = {
    account_id: "dc",
    amount_cents: -15000,
    category: FEE_CATEGORY,
    refund_kind: null,
    tags: null,
    spending_type: null,
    date: "2026-03-01",
  };
  expect(cardValue(card, [fee], 0, [], "2026-11-20").fee_missing_cents).toBe(0);
  expect(
    cardValue({ ...card, closed_on: "2026-01-01" }, [], 0, [], "2026-11-20").fee_missing_cents,
  ).toBe(0);
});

function fakeDb(rows: Record<string, unknown[]>) {
  return {
    from: (table: string) => {
      const builder: object = new Proxy(
        {},
        {
          get: (_t, name: string) =>
            name === "then"
              ? (ok: (v: unknown) => unknown) =>
                  Promise.resolve({ data: rows[table] ?? [], error: null }).then(ok)
              : () => builder,
        },
      );
      return builder;
    },
  } as unknown as Db;
}

it("counts a split credit once: its fee share in the bucket, the rest as a credit used", async () => {
  const credit = {
    id: "c",
    date: "2026-02-01",
    memo: "Credit",
    note: null,
    amount_cents: 10000,
    category: null,
    refund_kind: "credit",
    refund_of: null,
    tags: null,
    spending_type: null,
    account_id: "tc",
  };
  const { rows } = await loadCardCredits(
    fakeDb({
      transactions: [credit],
      transaction_allocations: [{ id: "a1", amount_cents: 3000, transactions: credit }],
    }),
  );
  expect(cardValue(card, rows, 0)).toMatchObject({ net_cost_cents: -3000, credits_cents: 7000 });
});

it("minimum spend subtracts refunds of counted purchases and leaves out the annual fee", () => {
  const earning = { ...card, bonus_min_spend_cents: 300000, bonus_deadline: "2026-04-01" };
  const rows = [
    t({ id: "p", amount_cents: -150000 }),
    t({ id: "r", amount_cents: 50000, refund_of: "p", refund_kind: "refund" }),
    t({ id: "fee", amount_cents: -25000, category: FEE_CATEGORY }),
    t({ id: "other", amount_cents: 2000, refund_of: "elsewhere", refund_kind: "refund" }),
  ];
  expect(cardValue(earning, [], 0, rows).spent_cents).toBe(100000);
});

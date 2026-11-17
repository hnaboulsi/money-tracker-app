import { describe, expect, it } from "vitest";
import { allSchemas as schemas, handlers, schemas as saveSchemas } from "./test-tools";
import type { Db } from "../supabase";

describe("write tool inputs", () => {
  it("accepts valid accounts, holdings and flights and rejects bad ones", () => {
    expect(
      saveSchemas.save_account.safeParse({ account: "Travel Card", hidden: true }).success,
    ).toBe(true);
    expect(saveSchemas.save_account.safeParse({ name: "New", kind: "crypto" }).success).toBe(false);
    expect(
      saveSchemas.save_account.safeParse({ account: "Travel Card", last4: "00a0" }).success,
    ).toBe(false);
    expect(
      saveSchemas.save_holding.safeParse({
        account: "Brokerage",
        symbol: "ABC",
        shares: 4.5,
        cost_basis: 1000,
      }).success,
    ).toBe(true);
    expect(
      saveSchemas.save_holding.safeParse({ account: "Brokerage", symbol: "ABC", shares: -1 })
        .success,
    ).toBe(false);
    expect(
      schemas.save_flight.safeParse({
        date: "2025-03-12",
        status: "cancelled",
        route: "LHR-BOS",
        points: 50000,
        cash: 150.25,
        refunded: 120.5,
      }).success,
    ).toBe(true);
    expect(schemas.save_flight.safeParse({ date: "Mar 12", route: "LHR-BOS" }).success).toBe(false);
  });
});

it.each([
  { needs_review: false },
  { memo: "Updated comment" },
  { credits_used: "90.25 Delta credit" },
])("a partial flight edit preserves the existing booking: %j", async (edit) => {
  const parsed = schemas.save_flight.parse({ id: "14000000-0000-4000-8000-000000000001", ...edit });
  expect(parsed).toEqual({ id: "14000000-0000-4000-8000-000000000001", ...edit });
  expect(schemas.save_flight.safeParse({ needs_review: true }).success).toBe(false);
  const current = {
    id: parsed.id,
    date: "2026-03-05",
    route: "DEN-MIA",
    status: "cancelled",
    cash_cents: 15025,
    refunded_cents: 12050,
    points: 20000,
    program: "MileagePlus",
    memo: "Keep this note",
    credits_used: "Original credit",
    needs_review: true,
  };
  let saved: unknown;
  const db = {
    from() {
      return {
        select() {
          return {
            eq() {
              return { maybeSingle: async () => ({ data: current, error: null }) };
            },
          };
        },
      };
    },
    rpc(_fn: string, p: { p_args: unknown; p_before: unknown }) {
      saved = { args: p.p_args, before: p.p_before };
      return Promise.resolve({ data: "draft", error: null });
    },
  } as unknown as Db;
  await handlers.save_flight(db, parsed);
  expect(saved).toMatchObject({
    args: {
      date: "2026-03-05",
      route: "DEN-MIA",
      status: "cancelled",
      program: "MileagePlus",
      cash: 150.25,
      refunded: 120.5,
      points: 20000,
      memo: "Keep this note",
      credits_used: "Original credit",
      ...edit,
    },
    before: current,
  });
});

it("supports manual subscriptions and preserves omitted fields", async () => {
  const id = "15000000-0000-4000-8000-000000000001";
  expect(
    schemas.save_subscription.safeParse({ name: "Manual", amount: 0, interval: "yearly" }).success,
  ).toBe(true);
  for (const value of [
    { name: "Missing" },
    { name: "Negative", amount: -1, interval: "monthly" },
    { name: "Fraction", amount: 1.001, interval: "monthly" },
  ])
    expect(schemas.save_subscription.safeParse(value).success).toBe(false);
  expect(schemas.delete_row.safeParse({ table: "subscriptions", id }).success).toBe(true);
  const current = { id, name: "Manual", amount_cents: 1200, interval: "yearly" };
  let saved: unknown;
  const db = {
    from() {
      return {
        select() {
          return {
            eq() {
              return { single: async () => ({ data: current, error: null }) };
            },
          };
        },
      };
    },
    rpc(_fn: string, p: { p_args: unknown; p_before: unknown }) {
      saved = { args: p.p_args, before: p.p_before };
      return Promise.resolve({ data: "draft", error: null });
    },
  } as unknown as Db;
  await handlers.save_subscription(db, schemas.save_subscription.parse({ id, name: "Renamed" }));
  expect(saved).toMatchObject({
    args: { id, name: "Renamed", amount_cents: 1200, interval: "yearly" },
    before: current,
  });
  await handlers.save_subscription(db, schemas.save_subscription.parse({ id, amount: 0 }));
  expect(saved).toMatchObject({
    args: { id, name: "Manual", amount_cents: 0, interval: "yearly" },
  });
});

import { expect, it, vi } from "vitest";
import { handlers } from "./test-tools";
import type { Db } from "../supabase";

function fakeDb(row: Record<string, unknown>) {
  const rpc = vi.fn().mockResolvedValue({ data: "change", error: null });
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: row, error: null }) };
  return { db: { from: () => q, rpc } as unknown as Db, rpc };
}
const id = "10000000-0000-4000-8000-000000000001";
it("wallet edits send only requested fields, preserve explicit nulls, and attach the original row", async () => {
  const row = {
    id,
    issuer: "Test",
    kind: "other",
    amount_cents: 10000,
    memo: "old",
    expires_on: "2027-01-01",
  };
  const { db, rpc } = fakeDb(row);
  await handlers.save_travel_credit(db, { id, memo: "new", cost: null });
  expect(rpc.mock.calls[0][1]).toMatchObject({
    p_args: { id, memo: "new", cost_cents: null },
    p_before: row,
  });
  expect(rpc.mock.calls[0][1].p_args).toEqual({ id, memo: "new", cost_cents: null });
});
it("trip edits send link deltas, not a stale replacement array", async () => {
  const { db, rpc } = fakeDb({ id, name: "Trip", transaction_ids: ["old", "keep"] });
  await handlers.save_trip(db, { id, memo: "new", remove_transactions: ["old"] });
  expect(rpc.mock.calls[0][1].p_args).toEqual({ id, memo: "new", remove_transactions: ["old"] });
});
it("itinerary and benefit edits preserve omitted fields and translate money once", async () => {
  const item = fakeDb({
    id,
    trip_id: "trip",
    name: "Trip",
    title: "Hotel",
    starts_on: "2026-11-01",
    cash_cents: 10000,
  });
  await handlers.save_trip_item(item.db, { id, cost: 25, memo: "new" });
  expect(item.rpc.mock.calls[0][1].p_args).toEqual({ id, cash_cents: 2500, memo: "new" });
  const benefit = fakeDb({
    id,
    card_id: "card",
    name: "Benefit",
    amount_cents: 10000,
    period: "annual",
  });
  await handlers.save_card_benefit(benefit.db, { id, amount: 150 });
  expect(benefit.rpc.mock.calls[0][1].p_args).toEqual({ id, amount_cents: 15000 });
});

it("MCP credit edits carry explicit expiration status without changing other fields", async () => {
  const row = {
    id,
    issuer: "Example",
    kind: "other",
    amount_cents: 10000,
    expiry_status: "unknown",
    expires_on: null,
  };
  const { db, rpc } = fakeDb(row);
  await handlers.save_travel_credit(db, { id, expiry_status: "expired" });
  expect(rpc.mock.calls[0][1].p_args).toEqual({ id, expiry_status: "expired" });
  expect(rpc.mock.calls[0][1].p_before).toEqual(row);
});

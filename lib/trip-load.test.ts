import { expect, it } from "vitest";
import { loadTrip } from "./trip-load";
import { creditPrice } from "./trips";
import type { Db } from "./supabase";

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  return {
    from: (table: string) => {
      let rows = tables[table] ?? [];
      const q = {
        select: () => q,
        order: () => q,
        range: () => q,
        or: () => q,
        eq(k: string, v: unknown) {
          rows = rows.filter((r) => r[k] === v);
          return q;
        },
        in(k: string, v: unknown[]) {
          rows = rows.filter((r) => v.includes(r[k]));
          return q;
        },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(ok),
      };
      return q;
    },
  } as unknown as Db;
}

it("keeps a restored credit's cost when the booking it came from is on another trip", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const bought = {
    id: "bought",
    owner: "Maya",
    cost_cents: 6000,
    amount_cents: 8000,
    from_flight_id: null,
  };
  const back = {
    id: "back",
    owner: "Delta",
    cost_cents: null,
    amount_cents: 8000,
    from_flight_id: "f1",
  };
  const db = fakeDb({
    trips: [
      { id, name: "Trip", starts_on: null, ends_on: null, cancelled: false, transaction_ids: [] },
    ],
    flights: [
      { id: "f1", trip_id: "other", status: "cancelled", transaction_ids: [] },
      {
        id: "f2",
        trip_id: id,
        status: "flown",
        transaction_ids: [],
        cash_cents: 0,
        extras_cents: 0,
        points: null,
        program: "",
      },
    ],
    trip_items: [],
    travel_credits: [bought, back],
    travel_credit_uses: [
      { id: "u1", credit_id: "bought", flight_id: "f1", trip_id: null, amount_cents: 8000 },
      { id: "u2", credit_id: "back", flight_id: "f2", trip_id: null, amount_cents: 8000 },
    ],
  });
  const detail = (await loadTrip(db, id))!;
  expect(detail.totals.credit_uses.map((u) => u.id)).toEqual(["u2"]);
  expect(creditPrice(back, [bought, back], detail.uses)).toMatchObject({
    cost_cents: 6000,
    owner: "Maya",
  });
});

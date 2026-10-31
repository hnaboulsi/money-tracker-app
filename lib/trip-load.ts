import { all, allByIds, maybe, type Db } from "./supabase";
import { linkedIds, tripTotals } from "./trips";
import { z } from "zod";

export async function loadTrip(db: Db, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const trip = maybe(await db.from("trips").select("*").eq("id", id).maybeSingle());
  if (!trip) return null;
  const [flights, items] = await Promise.all([
    all((f, t) =>
      db.from("flights").select("*").eq("trip_id", id).order("date").order("id").range(f, t),
    ),
    all((f, t) =>
      db
        .from("trip_items")
        .select("*")
        .eq("trip_id", id)
        .order("starts_on")
        .order("start_time", { nullsFirst: true })
        .order("id")
        .range(f, t),
    ),
  ]);
  const [tripUses, flightUses] = await Promise.all([
    all((f, t) =>
      db.from("travel_credit_uses").select("*").eq("trip_id", id).order("id").range(f, t),
    ),
    allByIds(
      flights.map((f) => f.id),
      (chunk, f, t) =>
        db.from("travel_credit_uses").select("*").in("flight_id", chunk).order("id").range(f, t),
    ),
  ]);
  const uses = [...new Map([...tripUses, ...flightUses].map((use) => [use.id, use])).values()];
  // A restored credit is priced by the use on the booking it came from, which may be on another trip.
  const credits = await all((f, t) =>
    db.from("travel_credits").select("id, from_flight_id").order("id").range(f, t),
  );
  const fromFlight = new Map(credits.map((c) => [c.id, c.from_flight_id]));
  const seen = new Set(flights.map((f) => f.id));
  for (let found = uses; ;) {
    const next = [
      ...new Set(
        found
          .map((u) => fromFlight.get(u.credit_id))
          .filter((f): f is string => !!f && !seen.has(f)),
      ),
    ];
    if (!next.length) break;
    next.forEach((f) => seen.add(f));
    found = (
      await allByIds(next, (chunk, f, t) =>
        db.from("travel_credit_uses").select("*").in("flight_id", chunk).order("id").range(f, t),
      )
    ).filter((u) => !uses.some((x) => x.id === u.id));
    uses.push(...found);
  }
  const ids = linkedIds(trip, flights, items);
  const [txns, ious] = ids.length
    ? await Promise.all([
        allByIds(ids, (chunk, f, t) =>
          db
            .from("transactions")
            .select(
              "id, date, memo:display_name, amount_cents, refund_of, refund_kind, stale, pending, note, accounts(name,externally_paid)",
            )
            .or(`id.in.(${chunk.join(",")}),refund_of.in.(${chunk.join(",")})`)
            .order("id")
            .range(f, t),
        ),
        allByIds(ids, (chunk, f, t) =>
          db
            .from("ious")
            .select(
              "id, person_id, transaction_id, amount_cents, is_settlement, settlement_for, payment_id, pledge, cash, people(name)",
            )
            .or(`transaction_id.in.(${chunk.join(",")}),settlement_for.in.(${chunk.join(",")})`)
            .order("id")
            .range(f, t),
        ),
      ])
    : [[], []];

  const located = txns.map((t) => ({
    ...t,
    externally_paid: t.accounts?.externally_paid ?? false,
  }));
  return {
    trip,
    flights,
    items,
    uses,
    ids,
    txns: located,
    ious,
    totals: tripTotals(trip, flights, items, uses, located, ious),
  };
}

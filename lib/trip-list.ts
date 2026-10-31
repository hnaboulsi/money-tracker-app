import { allByIds, type Db } from "./supabase";
import { linkedIds, tripTotals } from "./trips";
import type { Tables } from "./database.types";

export async function tripListCosts(
  db: Db,
  trips: Tables<"trips">[],
  flights: Tables<"flights">[],
  items: Tables<"trip_items">[],
) {
  const ids = [
    ...new Set(
      trips.flatMap((t) =>
        linkedIds(
          t,
          flights.filter((f) => f.trip_id === t.id),
          items.filter((i) => i.trip_id === t.id),
        ),
      ),
    ),
  ];
  const [txns, ious] = await Promise.all([
    allByIds(ids, (chunk, f, t) =>
      db
        .from("transactions")
        .select("id,amount_cents,refund_of,refund_kind,stale,pending,accounts(externally_paid)")
        .or(`id.in.(${chunk.join(",")}),refund_of.in.(${chunk.join(",")})`)
        .order("id")
        .range(f, t),
    ),
    allByIds(ids, (chunk, f, t) =>
      db
        .from("ious")
        .select(
          "id,transaction_id,amount_cents,payment_id,pledge,cash,is_settlement,settlement_for,person_id",
        )
        .or(`transaction_id.in.(${chunk.join(",")}),settlement_for.in.(${chunk.join(",")})`)
        .order("id")
        .range(f, t),
    ),
  ]);
  const located = txns.map((t) => ({
    ...t,
    externally_paid: t.accounts?.externally_paid ?? false,
  }));
  return new Map(
    trips.map((t) => [
      t.id,
      tripTotals(
        t,
        flights.filter((f) => f.trip_id === t.id),
        items.filter((i) => i.trip_id === t.id),
        [],
        located,
        ious,
      ),
    ]),
  );
}

// Finds the records a tool call refers to, or says what is wrong with the reference.
import type { Tables } from "../database.types";
import { maybe, must, type Db } from "../supabase";

// An exact name wins; otherwise the name may be part of exactly one.
function matchName<T extends { name: string }>(rows: T[], wanted: string) {
  const n = wanted.trim().toLowerCase();
  const exact = rows.filter((r) => r.name.toLowerCase() === n);
  const partial = rows.filter((r) => r.name.toLowerCase().includes(n));
  return exact.length === 1 ? exact[0] : partial.length === 1 ? partial[0] : undefined;
}

export async function findAccount(db: Db, account: string) {
  const rows = must(await db.from("accounts").select("id, name"));
  const row = matchName(rows, account);
  if (!row)
    throw new Error(
      `No single account matches "${account}". Options: ${rows.map((r) => r.name).join(", ") || "none"}`,
    );
  return row;
}

// A write adds people it does not know, so its summary marks them.
export async function personLabel(db: Db, person: string) {
  const rows = must(await db.from("people").select("id, name"));
  return matchName(rows, person) ? person : `${person} (new)`;
}

export async function findTransaction(db: Db, transactionId: string) {
  const row = maybe(
    await db
      .from("transactions")
      .select("id, date, memo, amount_cents")
      .eq("id", transactionId)
      .maybeSingle(),
  );
  if (!row) throw new Error(`No transaction ${transactionId}`);
  return row;
}

type Table =
  | "card_credits"
  | "flights"
  | "transactions"
  | "travel_credit_uses"
  | "travel_credits"
  | "trip_items"
  | "trips";
export async function findRow<T extends Table>(db: Db, table: T, rowId: string, label: string) {
  const row = maybe(
    await db
      .from(table as Table)
      .select("*")
      .eq("id", rowId)
      .maybeSingle(),
  );
  if (!row) throw new Error(`No ${label} ${rowId}`);
  return row as unknown as Tables<T>;
}

export async function tripName(db: Db, tripId: string) {
  const trip = maybe(await db.from("trips").select("name").eq("id", tripId).maybeSingle());
  if (!trip) throw new Error(`No trip ${tripId}`);
  return trip.name;
}

export async function flightLabel(db: Db, flightId: string) {
  const flight = maybe(
    await db.from("flights").select("route, date").eq("id", flightId).maybeSingle(),
  );
  if (!flight) throw new Error(`No flight ${flightId}`);
  return `${flight.route} ${flight.date}`;
}

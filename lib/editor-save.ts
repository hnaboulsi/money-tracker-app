import { maybe, must, type Db } from "./supabase";

type Values = Record<string, string | number | boolean | null | undefined>;
type Table =
  | "transactions"
  | "flights"
  | "accounts"
  | "holdings"
  | "cards"
  | "points_programs"
  | "subscriptions"
  | "card_statements"
  | "card_payments"
  | "app_settings"
  | "travel_credits"
  | "card_credits"
  | "trips"
  | "trip_items"
  | "travel_credit_uses"
  | "credit_uses"
  | "inquiries"
  | "people"
  | "ious"
  | "followups";
// The action chooses the table, key and editable fields; client baselines only constrain an update, never authorize it.
export async function saveEditor(
  db: Db,
  table: Table,
  fd: FormData,
  build: (data: FormData) => Values,
  key = "id",
  identity?: string | boolean,
) {
  const row = build(fd),
    id = identity ?? String(fd.get(key) ?? "");
  const duplicate = (e: { code?: string } | null) => {
    if (e?.code !== "23505") return;
    if (table === "accounts") throw new Error(`You already have an account named "${row.name}"`);
    if (table === "card_statements")
      throw new Error("This card already has a statement that closed on that date");
  };
  if (!id) {
    const r = await db.from(table).insert(row as never);
    duplicate(r.error);
    must(r);
    return;
  }
  const raw = fd.get("_before");
  if (!raw) throw new Error("Refresh this editor before saving; your draft is still here.");
  const baseline: unknown = JSON.parse(String(raw));
  if (
    !baseline ||
    typeof baseline !== "object" ||
    Array.isArray(baseline) ||
    Object.values(baseline).some((v) => typeof v !== "string")
  )
    throw new Error("Invalid editor baseline");
  const old = new FormData();
  for (const [k, v] of Object.entries(baseline)) old.set(k, v as string);
  const before = build(old);
  const patch = Object.fromEntries(
    Object.entries(row).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k])),
  );
  // Each changed field participates in the same UPDATE predicate, so another writer cannot slip between check and save.
  const changed = Object.keys(patch);
  if (changed.length && table === "holdings") patch.updated_at = new Date().toISOString();
  if (changed.includes("balance") && table === "points_programs")
    patch.balance_updated_at = new Date().toISOString();
  let query = db
    .from(table)
    .update(patch as never)
    .eq(key, id);
  for (const k of changed) query = before[k] == null ? query.is(k, null) : query.eq(k, before[k]);
  const result = changed.length ? await query.select("*") : { data: [], error: null };
  duplicate(result.error);
  const updated = must(result);
  const current = updated[0] ?? maybe(await db.from(table).select("*").eq(key, id).maybeSingle());
  if (!current) throw new Error("That record no longer exists. Your draft is still here.");
  if (!updated.length && changed.some((k) => (current as unknown as Values)[k] !== patch[k]))
    throw new Error(
      "This field changed elsewhere. Refresh before retrying; your draft is still here.",
    );
  const saved = Object.fromEntries([...fd].filter(([k]) => k !== "_before")) as Record<
    string,
    string
  >;
  const aliases: Record<string, string> = {
    amount: "amount_cents",
    cash: "cash_cents",
    refunded: "refunded_cents",
    annual_fee: "annual_fee_cents",
    cost_basis: "cost_basis_cents",
    market_value: "market_value_cents",
    avoidable_premium: "avoidable_premium_cents",
    cost: "cost_cents",
    fare: "fare_cents",
    extras: "extras_cents",
    my_cost: "my_cost_cents",
    bonus_min_spend: "bonus_min_spend_cents",
    ...(table === "card_statements" ? { balance: "balance_cents" } : {}),
    ...(table === "followups" ? { amount: "expected_cents" } : {}),
  };
  for (const k of new Set([...Object.keys(saved), ...Object.keys(baseline)])) {
    const column = aliases[k] ?? k;
    if (!(column in row) || !(column in current)) continue;
    const value = (current as unknown as Values)[column];
    if (typeof value === "boolean") {
      if (value) saved[k] = "on";
      else delete saved[k];
    } else
      saved[k] = value == null ? "" : aliases[k] ? (Number(value) / 100).toFixed(2) : String(value);
  }
  return { saved };
}

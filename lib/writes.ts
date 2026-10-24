// Writes shared by the app and the MCP server, made with the caller's client (RLS applies).
import { matchingShares } from "./reimburse";
import { dupIou } from "./log-apply";
import { likeEscape, maybe, must, mustTouch, type Db } from "./supabase";
import { today } from "./money";
import type { Database, Json } from "./database.types";

type Update<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Update"];

type NewTxn = {
  account_id: string;
  amount_cents: number;
  memo: string;
  date?: string;
  category?: string | null;
  note?: string | null;
  ious?: { person_id: string; amount_cents: number }[];
};

export async function addTransaction(db: Db, t: NewTxn) {
  if (!t.memo.trim()) throw new Error("Memo is required");
  if (!t.amount_cents) throw new Error("Amount is required");
  const date = t.date || today();
  return must(
    await db.rpc("add_transaction_atomic", {
      payload: { ...t, date } as Json,
    }),
  );
}

const TXN_FIELDS = [
  "memo",
  "note",
  "category",
  "spending_type",
  "refund_of",
  "refund_kind",
  "date",
  "amount_cents",
  "account_id",
] as const;
type TxnPatch = Pick<Update<"transactions">, (typeof TXN_FIELDS)[number]>;

export async function updateTransaction(db: Db, id: string, patch: TxnPatch) {
  // only the editable fields, so an MCP caller can't set source_id, matched_at, etc.
  const clean: TxnPatch = Object.fromEntries(
    Object.entries(patch).filter(
      ([k, v]) => v !== undefined && (TXN_FIELDS as readonly string[]).includes(k),
    ),
  );
  if (clean.refund_of === id) throw new Error("A transaction can't refund itself");
  mustTouch(await db.from("transactions").update(clean).eq("id", id).select("id"), "transaction");
}

export async function addIou(
  db: Db,
  i: {
    person_id: string;
    amount_cents: number;
    date?: string;
    memo?: string;
    transaction_id?: string | null;
    pledge?: boolean;
  },
) {
  if (!i.amount_cents) throw new Error("IOU amount is required");
  return must(
    dupIou(
      await db
        .from("ious")
        .insert({
          person_id: i.person_id,
          amount_cents: i.amount_cents,
          date: i.date || today(),
          memo: i.memo ?? "",
          transaction_id: i.transaction_id || null,
          pledge: !!i.pledge,
        })
        .select("id")
        .single(),
    ),
  ).id;
}

export async function settleUp(
  db: Db,
  person_id: string,
  transaction_id?: string | null,
  expected_balance?: number,
  cash = false,
) {
  return must(
    await db.rpc("settle_person", {
      person: person_id,
      settlement_date: today(),
      repayment: transaction_id ?? null,
      ...(cash ? { cash } : {}),
      ...(expected_balance === undefined ? {} : { expected_balance }),
    }),
  );
}

export async function recordPayment(
  db: Db,
  a: {
    person_id: string;
    purchases: string[];
    amount_cents: number;
    memo: string;
    transaction_id: string | null;
    cash: boolean;
    expected_balance?: number;
  },
) {
  if (!a.purchases.length) throw new Error("Choose what this payment covers");
  if (!(a.amount_cents > 0)) throw new Error("Enter an amount");
  // The RPC checks the expected balance under lock but limits targeted
  // payments only by the gross purchases, which may omit prior offsets.
  const person = must(await db.from("people").select("name").eq("id", a.person_id).single());
  const { open, balance } = await matchingShares(db, person.name);
  if (a.expected_balance !== undefined && balance !== a.expected_balance)
    throw new Error("Balance changed since it was read");
  if (a.purchases.some((id) => !open.some((o) => o.purchase_id === id)))
    throw new Error("Check the selected purchases again");
  if (!Number.isSafeInteger(balance) || a.amount_cents > balance)
    throw new Error("Payment exceeds the outstanding balance");
  return must(
    await db.rpc("settle_person", {
      person: a.person_id,
      settlement_date: today(),
      repayment: a.transaction_id,
      purchases: a.purchases,
      amount: a.amount_cents,
      memo: a.memo || null,
      cash: a.cash,
      expected_balance: balance,
    }),
  );
}

// find-or-create by unique name (people, points_programs)
export async function ensureNamed(db: Db, table: "people" | "points_programs", name: string) {
  const n = name.trim();
  if (!n) throw new Error("Name is required");
  const found = maybe(await db.from(table).select("id").ilike("name", likeEscape(n)).maybeSingle());
  if (found) return found.id;
  return must(await db.from(table).insert({ name: n }).select("id").single()).id;
}

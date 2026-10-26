import { must, type Db } from "@/lib/supabase";
import { addDays, today } from "@/lib/money";

export type PaymentOption = {
  id: string;
  date: string;
  memo: string;
  amount_cents: number;
  remaining_cents: number;
};

// Posted money in that can repay an IOU, with what is left of it after earlier repayments (fully used ones are dropped).
async function withRemaining(db: Db, rows: Omit<PaymentOption, "remaining_cents">[]) {
  if (!rows.length) return [];
  const used = must(
    await db
      .from("ious")
      .select("payment_id, transaction_id, amount_cents")
      .lt("amount_cents", 0)
      .or(
        `payment_id.in.(${rows.map((r) => r.id).join(",")}),transaction_id.in.(${rows.map((r) => r.id).join(",")})`,
      ),
  );
  return rows
    .map((r) => ({
      ...r,
      remaining_cents:
        r.amount_cents +
        used
          .filter((u) => u.payment_id === r.id || u.transaction_id === r.id)
          .reduce((t, u) => t + u.amount_cents, 0),
    }))
    .filter((r) => r.remaining_cents > 0);
}
const incoming = (db: Db) =>
  db
    .from("transactions")
    .select("id, date, memo:display_name, amount_cents")
    .gt("amount_cents", 0)
    .eq("pending", false)
    .eq("stale", false)
    .is("refund_of", null);

export async function likelyPayments(db: Db, name: string) {
  const first = name.split(" ")[0].replace(/[%_,()*\\]/g, "");
  if (!first) return [];
  return withRemaining(
    db,
    must(
      await incoming(db)
        .gte("date", addDays(today(), -120))
        .ilike("display_name", `%${first}%`)
        .order("date", { ascending: false })
        .limit(20),
    ),
  );
}

export async function searchPayments(db: Db, q: string) {
  const text = q.trim().replace(/[%_,()*\\]/g, "");
  if (!text) return [];
  const dollars = text.replace(/[$,]/g, "");
  let query = incoming(db);
  if (/^\d+(\.\d{1,2})?$/.test(dollars))
    query = query.eq("amount_cents", Math.round(Number(dollars) * 100));
  else if (/^\d{4}-\d{2}-\d{2}$/.test(text)) query = query.eq("date", text);
  else query = query.ilike("search", `%${text}%`);
  return withRemaining(db, must(await query.order("date", { ascending: false }).limit(30)));
}

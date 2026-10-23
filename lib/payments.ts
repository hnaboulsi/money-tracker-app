import { z } from "zod";
import { all, type Db } from "./supabase";
import { addDays, dayDiff, today, toCents } from "./money";
import type { Tables } from "./database.types";

const id = z.string().uuid();
const amount = z
  .number()
  .finite()
  .nonnegative()
  .refine((v) => {
    try {
      return /^\d+(?:\.\d{1,2})?$/.test(String(v)) && Number.isSafeInteger(toCents(String(v)));
    } catch {
      return false;
    }
  }, "Use whole cents");
export const paymentSchemas = {
  save_card_statement: z
    .object({
      id: id.optional(),
      account_id: id,
      closes_on: z.iso.date(),
      due_on: z.iso.date(),
      balance: amount,
      autopay: z.enum(["unknown", "off", "full"]).optional(),
      memo: z.string().max(2000).optional(),
    })
    .refine((a) => a.due_on > a.closes_on, "Due date must follow statement close")
    .refine((a) => a.closes_on <= today(), "Use a statement that has already closed"),
  save_card_payment: z.object({
    id: id.optional(),
    statement_id: id,
    amount: amount.refine((v) => v > 0, "Payment must be positive"),
    scheduled_on: z.iso.date(),
    scheduled: z.boolean().optional(),
    funding_account_id: id.nullable().optional(),
    card_transaction_id: id.nullable().optional(),
    bank_transaction_id: id.nullable().optional(),
    memo: z.string().max(1000).optional(),
  }),
};
export type Statement = Tables<"card_statement_status">;
export function paymentState(
  s: Pick<
    Statement,
    "balance_cents" | "paid_cents" | "scheduled_cents" | "planned_cents" | "due_on"
  >,
  now = today(),
) {
  const remaining = Math.max(s.balance_cents - s.paid_cents, 0);
  const toArrange = Math.max(remaining - s.scheduled_cents, 0);
  const overlap =
    s.scheduled_cents + s.planned_cents > remaining
      ? s.scheduled_cents + s.planned_cents - remaining
      : 0;
  const label = overlap
    ? "Review overlapping payment plans"
    : !remaining
      ? s.balance_cents
        ? "Paid · card posted"
        : "No payment due"
      : s.due_on < now
        ? "Overdue · check issuer"
        : s.scheduled_cents >= remaining
          ? "Scheduled · awaiting card posting"
          : s.planned_cents >= toArrange
            ? "Planned · schedule with issuer"
            : s.due_on <= addDays(now, 7)
              ? "Due soon · needs attention"
              : "Needs payment plan";
  return {
    overlap_cents: overlap,
    remaining_cents: remaining,
    to_arrange_cents: toArrange,
    unplanned_cents: Math.max(remaining - s.scheduled_cents - s.planned_cents, 0),
    label,
  };
}

// Estimates the statement after one you entered. The due day repeats every month; the close is this
// card's own gap before it, taken from the entered statement. Due days 29-31 clamp to a short month.
export function nextStatement(s: { closes_on: string; due_on: string }) {
  const [y, m, d] = s.due_on.split("-").map(Number); // m is 1-based, so as a 0-based month index it is next month
  const due_on = new Date(Date.UTC(y, m, Math.min(d, new Date(Date.UTC(y, m + 1, 0)).getUTCDate())))
    .toISOString()
    .slice(0, 10);
  return { closes_on: addDays(due_on, -Math.round(dayDiff(s.closes_on, s.due_on))), due_on };
}
export async function paymentWorkflow(db: Db) {
  const [statements, accounts] = await Promise.all([
    all((f, t) =>
      db.from("card_statement_status").select("*").order("due_on").order("id").range(f, t),
    ),
    all((f, t) =>
      db
        .from("accounts")
        .select("id,name,balance_cents,balance_at,simplefin_id")
        .eq("kind", "credit")
        .eq("hidden", false)
        .order("name")
        .range(f, t),
    ),
  ]);
  const current = statements.filter((s) => s.latest).map((s) => ({ ...s, ...paymentState(s) }));
  const earlier = statements.filter((s) => !s.latest).map((s) => ({ ...s, ...paymentState(s) }));
  const unresolved = earlier.filter((s) => s.remaining_cents > 0 || s.overlap_cents > 0);
  // closed: the issuer has probably made the statement by now, but it isn't entered yet
  const now = today();
  const upcoming = current.map((s) => {
    const n = nextStatement(s);
    return {
      account_id: s.account_id,
      account_name: s.account_name,
      estimated: true,
      ...n,
      closed: n.closes_on <= now,
    };
  });
  return {
    current,
    unresolved,
    upcoming,
    history: earlier.filter((s) => !s.remaining_cents && !s.overlap_cents),
    missing: accounts.filter((a) => !current.some((s) => s.account_id === a.id)),
    note: "upcoming is an estimate of each card's next statement (same due day; same close-to-due gap as the entered one); closed=true means it has probably closed but is not entered yet, so ask for its balance. Full statement balance is the target. Current balance is not the statement balance. Planned or scheduled is not paid; only an explicitly linked posted card credit counts. Earlier unresolved statements and schedules require issuer verification before arranging more money. Their balances may be carried in the latest statement: never add balances across cycles or assume an older scheduled payment is cancelled. No money is sent by this app.",
  };
}

// Spending, income, subscriptions, and refunds still to come.
import { z } from "zod";
import { income } from "../income";
import { logAndApply } from "../log-apply";
import { addDays, fmt, today } from "../money";
import { recurring } from "../recurring";
import { reviewMoney } from "../review";
import { spendingOverview } from "../spending-overview";
import { loadSubscriptions } from "../subscriptions";
import { all, must, type Db } from "../supabase";
import { cents, day, dollars, id, name, toDollars } from "./fields";
import { defineTool, READ, WRITE, WRITE_NOT_IDEMPOTENT } from "./tool";
import { addOnly, defined, existingRow, need, saveRow } from "./writes";

const MAX_ENTRIES = 100;

export const spendingTools = {
  get_spending: defineTool({
    description:
      "Monthly or annual posted spending, matching the Spending screen: net by default, or gross (charged before money back). Uses the app refund-month setting and excludes pending/stale and classified transfers/payments. Returns complete totals, category groups, previous-period comparison, chart history and up to 100 evidence rows.",
    annotations: READ,
    input: z.object({
      month: z.string().regex(/^\d{4}(-(0[1-9]|1[0-2]))?$/),
      account_id: id.optional(),
      basis: z.enum(["net", "gross"]).default("net"),
    }),
    async run(db, { month, account_id, basis }) {
      const r = await spendingOverview(db, month, account_id, basis === "gross");
      return {
        ...r.current,
        basis,
        previous_period: r.previous_period,
        previous_total_cents: r.previous.total_cents,
        change_cents: r.change_cents,
        history: r.history,
        entries: r.current.entries.slice(0, MAX_ENTRIES),
        entries_truncated: r.current.entries.length > MAX_ENTRIES,
      };
    },
  }),
  get_income: defineTool({
    description:
      "Posted income for a month or year, separate from spending/refunds/repayments. Shares the Income screen policy. Total and entries use integer cents; at most 100 evidence rows.",
    annotations: READ,
    input: z.object({ month: z.string().regex(/^\d{4}(-\d{2})?$/) }),
    async run(db, { month }) {
      const data = await income(db, month);
      return {
        ...data,
        entries: data.entries.slice(0, MAX_ENTRIES),
        entries_truncated: data.entries.length > MAX_ENTRIES,
      };
    },
  }),
  review_money: defineTool({
    description:
      "Read-only review: uncategorized posted transactions (signed amount_cents), expected refunds and rewards including overdue and partial receipts (reward amounts are units except statement_credit and wallet_credit, which are cents), full-statement card payment queue, unresolved earlier payments and schedules, missing statements, stale/failed/partial syncs, unresolved coverage gaps, bank balances that differ from the ledger, charges pending over 7 days, possible duplicate charges, and over-refunded purchases. Never deletes or reconciles automatically. For scheduled use stay quiet unless a new actionable item or meaningful change occurs. Use query to inspect evidence before proposing writes.",
    annotations: READ,
    input: z.object({}),
    run: (db) => reviewMoney(db),
  }),
  detect_recurring_charges: defineTool({
    description:
      "Likely subscriptions from the last 13 months of purchases (steady amount, same day each month, still charging). Card payments and transfers excluded. Compare with the subscriptions table and use save_subscription to track one.",
    annotations: READ,
    input: z.object({}),
    async run(db) {
      const now = today();
      const [rows, subs] = await Promise.all([
        all((f, t) =>
          db
            .from("spending_entries")
            .select("id, date, memo:display_name, spent_cents")
            .gt("spent_cents", 0)
            .gte("date", addDays(now, -395))
            .order("entry_id")
            .range(f, t),
        ),
        db.from("subscriptions").select("name").then(must),
      ]);
      const charges = new Map<string, { date: string; memo: string; amount_cents: number }>();
      for (const r of rows) {
        const charge = charges.get(r.id) ?? { date: r.date, memo: r.memo, amount_cents: 0 };
        charge.amount_cents -= r.spent_cents;
        charges.set(r.id, charge);
      }
      const found = recurring([...charges.values()], now);
      return found.map((r) => ({
        merchant: r.memo,
        typical: toDollars(r.typical_cents),
        yearly: toDollars(r.yearly_cents),
        months_seen: r.months,
        last: r.last,
        // whole words, split like recurring(): "SQ COFFEE" must not count as tracked by "Squarespace"
        tracked: subs.some((s) =>
          s.name
            .toUpperCase()
            .match(/[A-Z]{2,}/g)
            ?.includes(r.merchant.split(" ")[0]),
        ),
      }));
    },
  }),
  get_subscriptions: defineTool({
    description:
      "Subscriptions with matched posted payment history, next charge, cancellation status and annual/monthly renewal cost. Shares the app's calculation. All money is integer cents; cancelled subscriptions leave renewal totals.",
    annotations: READ,
    input: z.object({}),
    async run(db) {
      const { rows, annual } = await loadSubscriptions(db);
      return {
        subscriptions: rows.map(({ s, ...r }) => ({ ...s, ...r })),
        annual_cents: annual,
        monthly_cents: Math.round(annual / 12),
      };
    },
  }),
  save_subscription: defineTool({
    description:
      "Adding or editing a manual subscription (name, price in dollars, monthly/yearly billing). Use query to find existing records first. Omitted fields stay unchanged. Tracking only; never signs up, cancels or pays a provider.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z
      .object({
        id: id.optional().describe("Existing subscriptions.id; omit to add"),
        name: name.optional(),
        amount: z
          .number()
          .finite()
          .nonnegative()
          .max(Number.MAX_SAFE_INTEGER / 1200)
          .refine((v) => /^\d+(?:\.\d{1,2})?$/.test(String(v)), "Use whole cents")
          .optional()
          .describe("Price in dollars for the billing interval, including zero"),
        interval: z.enum(["monthly", "yearly"]).optional(),
        match: z
          .string()
          .max(200)
          .optional()
          .describe(
            'Comma-separated words from the bank text that find its charges, e.g. "spotify, spotify usa"',
          ),
        cancelled_on: day
          .nullable()
          .optional()
          .describe(
            "Day the owner cancelled it; it ends after the period already paid. null reactivates",
          ),
      })
      .refine(
        (a) =>
          !!a.id || (a.name !== undefined && a.amount !== undefined && a.interval !== undefined),
        "New subscriptions need name, amount and interval",
      ),
    async run(db, a) {
      const prior = a.id
        ? must(await db.from("subscriptions").select("*").eq("id", a.id).single())
        : null;
      const name = a.name ?? prior?.name;
      const amount_cents = a.amount === undefined ? prior?.amount_cents : cents(a.amount);
      const interval = a.interval ?? prior?.interval;
      if (!name || amount_cents === undefined || !interval)
        throw new Error("Provide name, amount and interval");
      return logAndApply(
        db,
        "apply_record_change",
        "save_subscription",
        {
          id: prior?.id,
          name,
          amount_cents,
          interval,
          ...(a.match !== undefined ? { match: a.match } : {}),
          ...(a.cancelled_on !== undefined ? { cancelled_on: a.cancelled_on } : {}),
        },
        `${prior ? `Edit subscription ${prior.name} (${fmt(prior.amount_cents)} / ${prior.interval})` : "New subscription"} → ${name}, ${fmt(amount_cents)} / ${interval}. Tracking only; does not subscribe or cancel with the provider.`,
        prior ?? undefined,
      );
    },
  }),
  save_expected: defineTool({
    description:
      "Add, edit, close or reopen an expected refund or reimbursement for a posted purchase. It is not received money: link the real credit with reconcile_receipt; to unlink one, edit_transactions refund_of null. purchase_id and refund_kind are set only when adding.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      id: id.optional().describe("followups.id"),
      purchase_id: id.optional().describe("Required to add"),
      amount: dollars.positive().optional().describe("Expected dollars. Required to add"),
      due_on: day.optional().describe("Required to add"),
      refund_kind: z
        .enum(["refund", "reimbursement"])
        .optional()
        .describe("refund = merchant (default), reimbursement = employer or institution"),
      memo: z.string().max(1000).optional(),
      closed: z
        .boolean()
        .optional()
        .describe("Edit only: true closes it, false reopens it; receipts stay"),
    }),
    async run(db, { id: rowId, amount, ...a }) {
      if (!rowId) {
        if (a.closed !== undefined)
          throw new Error("closed is only for an existing expected refund");
        need({ ...a, amount }, "expected refund", "purchase_id", "amount", "due_on");
        return trackExpected(db, newExpected.parse({ ...a, amount }));
      }
      addOnly(a, "purchase_id", "refund_kind");
      return saveRow(
        db,
        "save_expected",
        "followups",
        "expected refund",
        await existingRow(db, "followups", rowId),
        defined({
          due_on: a.due_on,
          memo: a.memo,
          closed: a.closed,
          expected_cents: amount === undefined ? undefined : cents(amount),
        }),
      );
    },
  }),
  reconcile_receipt: defineTool({
    description:
      "Linking a real posted credit to a follow-up. Links refund_of and, for a benefit, logs actual usage. Partial receipts allowed; never duplicate-log.",
    annotations: WRITE,
    input: z.object({ followup_id: id, transaction_id: id }),
    async run(db, a) {
      const f = must(await db.from("followups").select("*").eq("id", a.followup_id).single());
      const r = must(await db.from("transactions").select("*").eq("id", a.transaction_id).single());
      const p = must(await db.from("transactions").select("*").eq("id", f.purchase_id).single());
      if (
        r.amount_cents <= 0 ||
        r.pending ||
        r.stale ||
        (f.refund_kind !== "reimbursement" && r.account_id !== p.account_id) ||
        r.date < p.date
      )
        throw new Error(
          "Choose a posted positive credit on the purchase account, on or after purchase",
        );
      return logAndApply(
        db,
        "apply_review_change",
        "reconcile_receipt",
        a,
        `Link receipt ${r.id}: ${r.date} ${r.memo} ${fmt(r.amount_cents)} to ${p.memo} (${p.id}); follow-up ${f.id}, expected ${fmt(f.expected_cents)}. Links ${f.refund_kind === "reimbursement" ? "reimbursement" : "merchant refund"}.`,
        { followup: f, receipt: r },
      );
    },
  }),
};

export const newExpected = z.object({
  refund_kind: z.enum(["refund", "reimbursement"]).default("refund"),
  purchase_id: id,
  amount: dollars.positive(),
  due_on: day,
  memo: z.string().max(1000).default(""),
});
async function trackExpected(db: Db, a: z.infer<typeof newExpected>) {
  const p = must(await db.from("transactions").select("*").eq("id", a.purchase_id).single());
  if (p.amount_cents >= 0 || p.pending || p.stale) throw new Error("Choose a posted purchase");
  const expected_cents = cents(a.amount);
  if (expected_cents > -p.amount_cents) throw new Error("Expected amount exceeds purchase");
  if (a.due_on < p.date) throw new Error("Due date is before purchase");
  return logAndApply(
    db,
    "apply_review_change",
    "track_expected",
    { ...a, expected_cents },
    `Expect ${fmt(expected_cents)} ${a.refund_kind === "reimbursement" ? "employer or institutional reimbursement" : "merchant refund"} for ${p.date} ${p.memo} (${p.id}), due ${a.due_on}. Note: ${a.memo}. Nothing received yet.`,
    p,
  );
}

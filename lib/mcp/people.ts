// Money owed between people: IOUs, shared purchases, repayments and settling up.
import { z } from "zod";
import { logAndApply } from "../log-apply";
import { fmt, today } from "../money";
import { allocate, openFor } from "../reimburse";
import { all, maybe, must, type Db } from "../supabase";
import { cents, day, dollars, id, name, text } from "./fields";
import { findTransaction, personLabel } from "./lookups";
import { defineTool, WRITE, WRITE_NOT_IDEMPOTENT } from "./tool";
import { addOnly, editRecord, loggedWrite, need } from "./writes";

export const peopleTools = {
  save_iou: defineTool({
    description:
      "Add or edit money owed between people. To record it being paid use record_repayment or settle_person, never an edit. person, transaction_id and pledge are set only when adding.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      id: id.optional(),
      person: name.optional().describe("Required to add; created if new"),
      amount: dollars
        .refine((v) => v !== 0, "Amount must not be zero")
        .optional()
        .describe(
          "Dollars; positive = they owe the owner, negative = the owner owes them. Required to add",
        ),
      date: day.optional().describe("Default today"),
      memo: text.optional(),
      transaction_id: id.optional().describe("The purchase it is for"),
      pledge: z
        .boolean()
        .optional()
        .describe("A promise or conditional gift, kept apart and never counted as owed"),
    }),
    async run(db, { id: rowId, ...a }) {
      if (!rowId) return addIou(db, need(a, "IOU", "person", "amount"));
      addOnly(a, "person", "transaction_id", "pledge");
      return editRecord(db, "edit_iou", {
        id: rowId,
        amount: a.amount,
        date: a.date,
        memo: a.memo,
      });
    },
  }),
  edit_person: defineTool({
    description: "Rename an existing person, preserving their IOUs and relationships.",
    annotations: WRITE,
    input: z.object({ id, name: name.optional() }),
    run: (db, a) => editRecord(db, "edit_person", a),
  }),
  allocate_shared_expense: defineTool({
    description:
      "Record who owes you what for a purchase you paid for others (one IOU per person per purchase; running it again updates the amount; all people together cannot exceed the purchase). When they pay, use record_repayment.",
    annotations: WRITE,
    input: z.object({
      transaction_id: id.describe("Your purchase"),
      shares: z
        .array(
          z.object({
            person: name,
            amount: dollars.positive().describe("Dollars this person owes you"),
          }),
        )
        .min(1)
        .max(20),
      memo: z.string().max(200).optional(),
    }),
    async run(db, a) {
      const t = await findTransaction(db, a.transaction_id);
      if (t.amount_cents >= 0) throw new Error("transaction_id must be a purchase (negative)");
      const shares = a.shares.map((s) => ({ person: s.person, amount_cents: cents(s.amount) }));
      if (shares.reduce((s, x) => s + x.amount_cents, 0) > -t.amount_cents)
        throw new Error("Shares add up to more than the purchase");
      return logAndApply(
        db,
        "apply_tracker_change",
        "allocate_shared_expense",
        { transaction_id: t.id, shares, memo: a.memo ?? "" },
        `Shared ${t.date} ${t.memo} ${fmt(t.amount_cents)}: ${shares.map((s) => `${s.person} owes ${fmt(s.amount_cents)}`).join(", ")}. When they pay, record it with record_repayment.`,
      );
    },
  }),
  record_repayment: defineTool({
    description:
      "Record money a person sent you as repaying their IOUs: one payment can cover part of one purchase or several purchases. For cash or a transfer that isn't in a synced account, use cash: true instead of payment_id. Their balance and each purchase's status (unpaid/partial/paid in iou_status) update, and the repaid amount lowers spending in each purchase's category. Refuses more than the payment or than they owe. Undo by deleting the repayment rows (delete_rows ious). For merchant refunds and card credits use edit_transactions refund_of instead.",
    annotations: WRITE,
    input: z
      .object({
        payment_id: id
          .optional()
          .describe("The incoming money (Zelle, Venmo, PayPal...) that pays the IOUs"),
        cash: z
          .boolean()
          .default(false)
          .describe(
            "true when the money never reached a synced account (cash, an unsynced transfer); then leave payment_id out",
          ),
        date: day.optional().describe("For cash: when it was received; default today"),
        person: name,
        amount: dollars
          .refine((v) => v > 0, "Positive dollars")
          .optional()
          .describe("For cash without allocations: how much they paid"),
        allocations: z
          .array(
            z.object({ purchase_id: id, amount: dollars.refine((v) => v > 0, "Positive dollars") }),
          )
          .min(1)
          .optional()
          .describe(
            "How much goes to each purchase; omit to pay their oldest open purchases first",
          ),
      })
      .refine((a) => a.cash !== !!a.payment_id, "Give payment_id, or cash: true (not both)")
      .refine((a) => !a.cash || a.allocations || a.amount, "Cash needs amount or allocations"),
    async run(db, a) {
      const pay = a.payment_id ? await findTransaction(db, a.payment_id) : null;
      if (pay && pay.amount_cents <= 0)
        throw new Error("payment_id must be money that came in (positive)");
      const used = pay
        ? must(await db.from("ious").select("amount_cents").eq("payment_id", pay.id)).reduce(
            (s, r) => s - r.amount_cents,
            0,
          )
        : 0;
      const { purchases: open, ambiguous, balance } = await openFor(db, a.person);
      if (ambiguous && !a.allocations)
        throw new Error("Choose purchases explicitly because other entries offset this balance");
      const allocations =
        a.allocations?.map((x) => ({
          purchase_id: x.purchase_id,
          amount_cents: cents(x.amount),
        })) ?? allocate(pay ? pay.amount_cents - used : cents(a.amount!), open);
      if (!allocations.length) throw new Error(`${a.person} has no open purchases left to repay`);
      if (
        allocations.some(
          (x) =>
            !open.some((o) => o.purchase_id === x.purchase_id && o.open_cents >= x.amount_cents),
        ) ||
        allocations.reduce((sum, x) => sum + x.amount_cents, 0) > balance
      )
        throw new Error("Check the selected purchases and outstanding balance");
      const memo = new Map(open.map((o) => [o.purchase_id, o.memo]));
      const from = pay ? `from ${pay.memo} ${pay.date}` : `in cash ${a.date ?? today()}`;
      return logAndApply(
        db,
        "apply_repayment_change",
        "record_repayment",
        pay
          ? { payment_id: pay.id, person: a.person, allocations }
          : { cash: true, date: a.date ?? today(), person: a.person, allocations },
        `${a.person} paid back ${fmt(allocations.reduce((s, x) => s + x.amount_cents, 0))} ${from}: ${allocations.map((x) => `${memo.get(x.purchase_id) ?? x.purchase_id} ${fmt(x.amount_cents)}`).join(", ")}.`,
      );
    },
  }),
  settle_person: defineTool({
    description:
      "Settle what a person owes (or is owed), like the app's Record payment form: the whole balance, or chosen purchases and part of an amount. A bank payment that is smaller than the whole balance settles the rest as forgiven unless purchases are given. To split one payment by exact amounts per purchase use record_repayment.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z
      .object({
        person_id: id,
        method: z
          .enum(["bank", "cash", "forgive"])
          .describe(
            "bank needs transaction_id. forgive writes the debt off: only when the owner says so",
          ),
        transaction_id: id.optional().describe("The posted payment, for method bank"),
        purchases: z
          .array(id)
          .min(1)
          .max(100)
          .optional()
          .describe("Only these purchases of what they owe; omit to settle the whole balance"),
        amount: dollars
          .positive()
          .optional()
          .describe("Dollars, for part of what those purchases owe; needs purchases"),
        memo: z.string().max(1000).optional(),
        date: day.optional().describe("For cash or forgive; default today"),
      })
      .refine(
        (a) => (a.method === "bank") === !!a.transaction_id,
        "Give transaction_id for method bank, and only then",
      )
      .refine((a) => a.amount === undefined || a.purchases, "amount needs purchases"),
    async run(db, a) {
      if (!a.purchases && a.memo === undefined) return settleBalance(db, a);
      const cash = a.method === "cash";
      const person = maybe(
        await db
          .from("person_balances")
          .select("id, name, balance_cents")
          .eq("id", a.person_id)
          .maybeSingle(),
      );
      if (!person) throw new Error("No such person");
      const owed = Number(person.balance_cents ?? 0),
        part = a.amount === undefined ? undefined : cents(a.amount);
      return loggedWrite(
        db,
        "settle_person",
        a,
        `${cash ? "Cash" : a.method === "bank" ? "Bank payment" : "Forgiveness"} for ${person.name}: ${part === undefined ? "all" : fmt(part)} of ${a.purchases ? `${a.purchases.length} purchase(s)` : `the ${fmt(owed)} balance`}`,
        { balance_cents: owed },
        async () =>
          must(
            await db.rpc("settle_person", {
              person: a.person_id,
              settlement_date: a.date ?? today(),
              repayment: a.transaction_id ?? null,
              expected_balance: owed,
              cash,
              ...(a.purchases ? { purchases: a.purchases } : {}),
              ...(part === undefined ? {} : { amount: part }),
              ...(a.memo === undefined ? {} : { memo: a.memo }),
            }),
          ),
      );
    },
  }),
};

async function addIou(
  db: Db,
  {
    memo = "",
    pledge = false,
    date = today(),
    ...a
  }: {
    person: string;
    amount: number;
    memo?: string;
    date?: string;
    transaction_id?: string;
    pledge?: boolean;
  },
) {
  if (a.transaction_id) await findTransaction(db, a.transaction_id);
  const amount_cents = cents(a.amount);
  const person = await personLabel(db, a.person);
  const what = `${fmt(Math.abs(amount_cents))}${memo ? ` — ${memo}` : ""}`;
  if (pledge)
    return logAndApply(
      db,
      "apply_repayment_change",
      "add_pledge",
      {
        person: a.person,
        amount_cents,
        date,
        memo,
        transaction_id: a.transaction_id ?? null,
      },
      `Pledge: ${amount_cents > 0 ? `${person} pledged you` : `you pledged ${person}`} ${what} (not counted as owed)`,
    );
  return logAndApply(
    db,
    "apply_record_change",
    "add_iou",
    { ...a, memo, pledge, date },
    `IOU: ${person} ${amount_cents > 0 ? "owes you" : "you owe"} ${what}`,
  );
}

async function settleBalance(
  db: Db,
  a: {
    person_id: string;
    method: "bank" | "cash" | "forgive";
    transaction_id?: string;
    date?: string;
  },
) {
  const cash = a.method === "cash";
  const date = a.date ?? today();
  const person = must(await db.from("people").select("id, name").eq("id", a.person_id).single());
  const entries = await all((from, to) =>
    db
      .from("ious")
      .select("amount_cents")
      .eq("person_id", a.person_id)
      .eq("pledge", false)
      .order("id")
      .range(from, to),
  );
  const balance = entries.reduce((sum, x) => sum + x.amount_cents, 0);
  if (a.transaction_id && !balance)
    throw new Error(
      "Nothing is owed, so this payment cannot settle anything; link it another way.",
    );
  if (a.transaction_id)
    must(await db.from("transactions").select("id").eq("id", a.transaction_id).single());
  const how = !balance
    ? "Marks the existing zero balance settled."
    : cash
      ? "Records an actual cash or unsynced repayment."
      : a.transaction_id
        ? `Repays open purchases from the payment, oldest first; any of the ${fmt(balance)} it does not cover is forgiven. Any unused part of the payment stays in Payments to match.`
        : `Adds a ${fmt(-balance)} settlement entry.`;
  return logAndApply(
    db,
    "apply_review_change",
    "settle_person",
    {
      person_id: a.person_id,
      date,
      transaction_id: a.transaction_id ?? null,
      cash,
      expected_balance: balance,
    },
    `Explicitly settle ${person.name}: balance ${fmt(balance)} → $0.00 on ${date}. ${how}${a.transaction_id ? ` Repayment transaction: ${a.transaction_id}.` : ""}`,
  );
}

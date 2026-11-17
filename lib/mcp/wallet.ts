// The Wallet: travel credits, gift cards and store credit, and what they paid for.
import { z } from "zod";
import { lostCents } from "../flights";
import { logAndApply } from "../log-apply";
import { fmt, today } from "../money";
import { OWNER_NAME } from "../owner";
import { maybe, must, type Db } from "../supabase";
import { benefitLeft, creditState, walletOverview } from "../wallet";
import { cents, day, dollars, id, name, note } from "./fields";
import { findRow, findTransaction, flightLabel, tripName } from "./lookups";
import { defineTool, READ, WRITE_NOT_IDEMPOTENT } from "./tool";
import { addOnly, changedFields, editRecord, need } from "./writes";

export const walletTools = {
  get_wallet: defineTool({
    description:
      "What the Wallet and Flights totals show: usable credits by expiry, each card benefit's current period and what is left of it, and points and cash spent on flights and lost to cancellations. All money is integer cents.",
    annotations: READ,
    input: z.object({}),
    async run(db) {
      const now = today();
      const [credits, uses, benefits, benefitUses, flights] = await Promise.all([
        db.from("travel_credit_status").select("*").order("created_at").then(must),
        db.from("travel_credit_uses").select("*").order("used_on").order("created_at").then(must),
        db
          .from("card_credits")
          .select("*, cards(name, open_date, closed_on)")
          .order("name")
          .then(must),
        db.from("credit_uses").select("*").order("date", { ascending: false }).then(must),
        db.from("flights").select("*").then(must),
      ]);
      const { available_cents, at_risk_cents } = walletOverview(credits, uses, now);
      const flown = flights.filter(
        (f) => f.status === "flown" && f.date <= now && f.kind === "flight",
      );
      return {
        usable_cents: available_cents,
        usable_with_expiry_cents: at_risk_cents,
        credits: credits
          .filter((c) => creditState(c, now) === "active")
          .toSorted((a, b) => (a.expires_on ?? "9999").localeCompare(b.expires_on ?? "9999")),
        expired_unused_cents: credits
          .filter((c) => creditState(c, now) === "expired")
          .reduce((s, c) => s + c.remaining_cents, 0),
        benefits: benefits
          .filter((b) => !b.cards?.closed_on)
          .map(({ cards, ...b }) => {
            const { start, next, used_cents, left_cents } = benefitLeft(
              b,
              benefitUses,
              cards?.open_date ?? null,
              now,
            );
            return {
              ...b,
              card: cards?.name,
              period_start: start,
              resets_on: next,
              used_cents,
              left_cents,
            };
          }),
        flights: {
          flown: flown.length,
          points_redeemed: flown.reduce((s, f) => s + (f.points ?? 0), 0),
          cash_cents: flown.reduce((s, f) => s + f.cash_cents + f.extras_cents, 0),
          lost_to_cancellations_cents: lostCents(
            flights.filter((f) => f.status === "cancelled"),
            credits.filter((c) => c.type === "travel"),
            now,
          ),
        },
      };
    },
  }),
  save_travel_credit: defineTool({
    description:
      "Adding or editing a travel credit (airline eCredit, portal credit, goodwill…): issuer, kind, amount in dollars, owner, document, expiry, the booking it came from. Read travel_credit_status first. Omitted fields stay unchanged.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      id: id
        .optional()
        .describe("travel_credits.id to edit (query travel_credit_status); omit to add"),
      issuer: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Who holds the value (an airline, store or travel portal), not necessarily the airline flown. Required to add",
        ),
      type: z
        .enum(["travel", "gift_card", "store_credit", "promo"])
        .optional()
        .describe("What it is; default travel"),
      name: z.string().optional().describe("Optional label; the app shows the issuer when blank"),
      kind: z
        .enum([
          "cancellation",
          "restored",
          "repricing",
          "goodwill",
          "price_match",
          "purchased",
          "gift",
          "return",
          "promo",
          "other",
        ])
        .optional()
        .describe(
          "How it arose. cancellation/restored give back a cancelled ticket's value; the others are extra value, never a refund. Required to add",
        ),
      restrictions: z.string().optional(),
      transaction_id: id
        .nullable()
        .optional()
        .describe(
          "The charge that bought it (gift card purchase). That charge is the only expense; uses are never expenses",
        ),
      trip_id: id.nullable().optional(),
      amount: dollars.positive().optional().describe("Original credit in dollars. Required to add"),
      owner: z
        .string()
        .optional()
        .describe('Whose account holds it, e.g. "Maya\'s airline account"'),
      cost: dollars
        .nonnegative()
        .nullable()
        .optional()
        .describe(
          "Dollars paid to acquire it (a credit bought for less than its value); null when it cost nothing extra",
        ),
      document: z.string().optional().describe("Ticket or credit number"),
      issued_on: day.nullable().optional(),
      expires_on: day.nullable().optional().describe("Null when not established; never guess"),
      expiry_status: z
        .enum(["unknown", "no_expiration", "expired"])
        .optional()
        .describe(
          "unknown uses the expiry date if present; no_expiration means confirmed never to expire; expired marks it expired even if the date is unknown",
        ),
      from_flight_id: id
        .nullable()
        .optional()
        .describe("flights.id of the booking that produced it"),
      card_id: id
        .nullable()
        .optional()
        .describe(
          "cards.id of the card that issued it (a card's annual travel credit or sign-up credit), so it counts toward that card",
        ),
      memo: note.optional(),
    }),
    async run(db, a) {
      const cur = a.id ? await findRow(db, "travel_credits", a.id, "travel credit") : null;
      const v = {
        issuer: cur?.issuer,
        kind: cur?.kind,
        amount_cents: cur?.amount_cents,
        cost_cents: cur?.cost_cents ?? null,
        owner: cur?.owner ?? OWNER_NAME,
        document: cur?.document ?? "",
        issued_on: cur?.issued_on ?? null,
        expires_on: cur?.expires_on ?? null,
        expiry_status: cur?.expiry_status ?? "unknown",
        from_flight_id: cur?.from_flight_id ?? null,
        memo: cur?.memo ?? "",
        type: cur?.type ?? "travel",
        name: cur?.name ?? "",
        restrictions: cur?.restrictions ?? "",
        transaction_id: cur?.transaction_id ?? null,
        trip_id: cur?.trip_id ?? null,
        card_id: cur?.card_id ?? null,
        ...Object.fromEntries(
          Object.entries(a).filter(([k, x]) => x !== undefined && k !== "amount" && k !== "cost"),
        ),
        ...(a.amount !== undefined ? { amount_cents: cents(a.amount) } : {}),
        ...(a.cost !== undefined ? { cost_cents: a.cost == null ? null : cents(a.cost) } : {}),
      };
      if (!v.issuer || !v.kind || !v.amount_cents)
        throw new Error("A new credit needs issuer, kind and amount");
      if (v.transaction_id) await findTransaction(db, v.transaction_id);
      if (v.trip_id) await tripName(db, v.trip_id);
      const from = v.from_flight_id ? await flightLabel(db, v.from_flight_id) : "";
      return logAndApply(
        db,
        "apply_wallet_change",
        "save_travel_credit",
        changedFields({ ...v, id: a.id }, a, { amount: "amount_cents", cost: "cost_cents" }),
        `${cur ? "Edit" : "Add"} ${v.issuer} credit ${fmt(v.amount_cents)} (${v.kind})${from ? ` from ${from}` : ""}${v.expires_on ? `, expires ${v.expires_on}` : ""}`,
        cur ?? undefined,
      );
    },
  }),
  save_credit_use: defineTool({
    description:
      "Record or edit a use of a one-time wallet credit. Refuses more than the credit has left. credit_id and transaction_id are set only when adding.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      id: id.optional().describe("travel_credit_uses.id"),
      credit_id: id.optional().describe("travel_credits.id. Required to add"),
      amount: dollars.positive().optional().describe("Dollars of the credit used. Required to add"),
      used_on: day
        .nullable()
        .optional()
        .describe("Day it was redeemed, not the departure date; null when unknown"),
      flight_id: id.nullable().optional(),
      trip_id: id
        .nullable()
        .optional()
        .describe("Trip it paid for (hotel, activity), when not a flight"),
      transaction_id: id
        .optional()
        .describe("Add only: a purchase it paid part of, for the record"),
      expense_category: name
        .nullable()
        .optional()
        .describe(
          "Counts a gift card or store credit use as spending in this category when buying the credit was not. Needs used_on",
        ),
      avoidable_premium: dollars
        .nonnegative()
        .nullable()
        .optional()
        .describe(
          "Dollars spent only because of the credit; the owner's estimate, may exceed the amount. Never a loss",
        ),
      memo: note.optional(),
    }),
    async run(db, { id: rowId, ...a }) {
      if (!rowId) return addCreditUse(db, need(a, "credit use", "credit_id", "amount"));
      addOnly(a, "credit_id", "transaction_id");
      return editRecord(db, "edit_credit_use", { id: rowId, ...a });
    },
  }),
};

type NewCreditUse = {
  credit_id: string;
  amount: number;
  used_on?: string | null;
  flight_id?: string | null;
  trip_id?: string | null;
  transaction_id?: string;
  expense_category?: string | null;
  avoidable_premium?: number | null;
  memo?: string;
};
async function addCreditUse(db: Db, a: NewCreditUse) {
  const c = maybe(
    await db
      .from("travel_credit_status")
      .select("issuer, remaining_cents")
      .eq("id", a.credit_id)
      .maybeSingle(),
  );
  if (!c) throw new Error(`No travel credit ${a.credit_id}`);
  const amount_cents = cents(a.amount),
    on = a.flight_id
      ? await flightLabel(db, a.flight_id)
      : a.trip_id
        ? await tripName(db, a.trip_id)
        : "";
  if (a.transaction_id) await findTransaction(db, a.transaction_id);
  if (amount_cents > c.remaining_cents)
    throw new Error(`Only ${fmt(c.remaining_cents)} of that ${c.issuer} credit is left`);
  const avoidable_premium_cents = a.avoidable_premium == null ? null : cents(a.avoidable_premium);
  return logAndApply(
    db,
    "apply_wallet_change",
    "record_credit_use",
    { ...a, amount_cents, avoidable_premium_cents },
    `Use ${fmt(amount_cents)} of ${c.issuer} credit${on ? ` on ${on}` : ""}${a.used_on ? `, redeemed ${a.used_on}` : ""}`,
  );
}

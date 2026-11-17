// Cards: fees and bonuses, statements and payments, benefits, inquiries and points balances.
import { z } from "zod";
import { defaultCardColor, validCardColor } from "../card-colors";
import { loadCards } from "../cards";
import { logAndApply } from "../log-apply";
import { fmt, today } from "../money";
import { paymentSchemas } from "../payments";
import { likeEscape, must, type Db } from "../supabase";
import { benefitRemaining } from "../wallet";
import { cents, day, dollars, id, name, note, text } from "./fields";
import { findRow, findTransaction } from "./lookups";
import { ADD, defineTool, READ, WRITE, WRITE_NOT_IDEMPOTENT } from "./tool";
import {
  addOnly,
  changedFields,
  defined,
  editRecord,
  existingRow,
  need,
  saveRow,
  type Row,
} from "./writes";

export const cardTools = {
  get_cards: defineTool({
    description:
      "Cards with sign-up bonus progress and net cost, plus Credits-page evidence rows and Wallet redemptions. Shares the app's calculations. All money is integer cents; points stay points.",
    annotations: READ,
    input: z.object({}),
    run: (db) => loadCards(db),
  }),
  save_card: defineTool({
    description:
      "Add or edit a card. Omitted fields stay unchanged. Use the owner's or issuer's terms, never guessed fees, dates or bonuses.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      id: id.optional(),
      name: name.optional().describe("Required to add"),
      account_id: id.nullable().optional(),
      annual_fee: dollars
        .nonnegative()
        .nullable()
        .optional()
        .describe("Dollars; null = unknown, not zero"),
      fee_date: day.nullable().optional(),
      open_date: day.nullable().optional(),
      closed_on: day.nullable().optional(),
      memo: text.optional(),
      color: z.string().refine(validCardColor, "Use a hex color such as #6C8FD0").optional(),
      bonus_points: z
        .number()
        .int()
        .nonnegative()
        .nullable()
        .optional()
        .describe("Sign-up bonus in points, never dollars"),
      bonus_program: z
        .string()
        .max(100)
        .optional()
        .describe("Program the bonus points are in, e.g. Airline Miles"),
      bonus_on: day
        .nullable()
        .optional()
        .describe("Date the bonus posted; null while still earning it"),
      bonus_min_spend: dollars
        .nonnegative()
        .nullable()
        .optional()
        .describe("Dollars to spend for the bonus"),
      bonus_deadline: day.nullable().optional(),
    }),
    async run(db, { id: rowId, annual_fee, bonus_min_spend, ...fields }) {
      const before = rowId ? await existingRow(db, "cards", rowId) : null;
      if (!before) need(fields, "card", "name");
      const patch = {
        ...defined(fields),
        ...(annual_fee !== undefined
          ? { annual_fee_cents: annual_fee == null ? null : cents(annual_fee) }
          : {}),
        ...(bonus_min_spend !== undefined
          ? { bonus_min_spend_cents: bonus_min_spend == null ? null : cents(bonus_min_spend) }
          : {}),
      };
      return saveRow(
        db,
        "save_card",
        "cards",
        `card ${before?.name ?? fields.name}`,
        before,
        patch,
        before || fields.color ? {} : { color: defaultCardColor(fields.name!) },
      );
    },
  }),
  save_card_statement: defineTool({
    description:
      "A statement from owner/issuer-provided closing date, due date and full statement balance. Never infer these from current account balance. Autopay is a user note, not proof of payment. Does not send money.",
    annotations: WRITE,
    input: paymentSchemas.save_card_statement,
    async run(db, a) {
      const account = must(
        await db.from("accounts").select("name,kind").eq("id", a.account_id).single(),
      );
      if (account.kind !== "credit") throw new Error("Choose a credit-card account");
      const prior = a.id
        ? must(await db.from("card_statements").select("*").eq("id", a.id).single())
        : null;
      const autopay = a.autopay ?? prior?.autopay ?? "unknown";
      const memo = a.memo ?? prior?.memo ?? "";
      const balance_cents = cents(a.balance);
      return logAndApply(
        db,
        "apply_payment_change",
        "save_card_statement",
        { ...a, autopay, memo, balance_cents },
        `Statement for ${account.name}: closes ${a.closes_on}, full balance ${fmt(balance_cents)}, due ${a.due_on}; autopay noted ${autopay}; note ${JSON.stringify(memo)}. Prior: ${JSON.stringify(prior)}. No money sent; current balance is not used as the statement balance.`,
        prior,
      );
    },
  }),
  save_card_payment: defineTool({
    description:
      "A payment plan or update its scheduling/posting evidence. Scheduled means owner already scheduled externally. Only a specifically verified posted card credit counts as paid. Optional bank debit confirms funding. Never treats a refund as payment; never sends money. Update existing plans rather than duplicate them.",
    annotations: WRITE,
    input: paymentSchemas.save_card_payment,
    async run(db, a) {
      const statement = must(
        await db.from("card_statements").select("*").eq("id", a.statement_id).single(),
      );
      const account = must(
        await db.from("accounts").select("name").eq("id", statement.account_id).single(),
      );
      const prior = a.id
        ? must(await db.from("card_payments").select("*").eq("id", a.id).single())
        : null;
      if (prior && prior.statement_id !== a.statement_id)
        throw new Error("Cannot move a payment between statements");
      const kept = (field: "funding_account_id" | "card_transaction_id" | "bank_transaction_id") =>
        a[field] === undefined ? (prior?.[field] ?? null) : a[field];
      const values = {
        ...a,
        scheduled: a.scheduled ?? prior?.scheduled ?? false,
        funding_account_id: kept("funding_account_id"),
        card_transaction_id: kept("card_transaction_id"),
        bank_transaction_id: kept("bank_transaction_id"),
        memo: a.memo ?? prior?.memo ?? "",
      };
      const transaction = async (rowId: string | null) =>
        rowId ? must(await db.from("transactions").select("*").eq("id", rowId).single()) : null;
      const card = await transaction(values.card_transaction_id);
      const bank = await transaction(values.bank_transaction_id);
      const funding = values.funding_account_id
        ? must(
            await db.from("accounts").select("name").eq("id", values.funding_account_id).single(),
          )
        : null;
      const amount_cents = cents(a.amount);
      return logAndApply(
        db,
        "apply_payment_change",
        "save_card_payment",
        {
          ...values,
          amount_cents,
          statement_before: statement,
          card_before: card,
          bank_before: bank,
        },
        `${account.name}, statement due ${statement.due_on}: ${fmt(amount_cents)} on ${a.scheduled_on}, funding ${funding?.name ?? "unknown"}, ${values.scheduled ? "owner says scheduled externally" : "plan only"}. Card receipt ${JSON.stringify(card)}; bank debit ${JSON.stringify(bank)}; note ${JSON.stringify(values.memo)}. Prior payment: ${JSON.stringify(prior)}. Only a verified posted card receipt counts as paid. No money will be sent.`,
        prior,
      );
    },
  }),
  save_card_benefit: defineTool({
    description:
      "Adding or editing a recurring card benefit (statement credit that resets monthly to yearly). Kept apart from one-time wallet credits.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      id: id.optional().describe("card_credits.id to edit; omit to add"),
      card: z.string().optional().describe("Card name, required to add"),
      name: z.string().trim().min(1).optional(),
      amount: dollars.positive().optional().describe("Dollars per period"),
      period: z.enum(["monthly", "quarterly", "semiannual", "annual"]).optional(),
      resets: z.enum(["calendar", "anniversary"]).optional(),
      memo: note.optional(),
    }),
    async run(db, a) {
      const cur = a.id ? await findRow(db, "card_credits", a.id, "card benefit") : null;
      let card_id = cur?.card_id;
      if (!cur) {
        const cards = must(await db.from("cards").select("id, name").is("closed_on", null));
        const hit = cards.filter((c) =>
          c.name.toLowerCase().includes((a.card ?? "").trim().toLowerCase()),
        );
        if (!a.card || hit.length !== 1)
          throw new Error(
            `Name one open card. Options: ${cards.map((c) => c.name).join(", ") || "none"}`,
          );
        card_id = hit[0].id;
      }
      const v = {
        card_id,
        name: a.name ?? cur?.name,
        amount_cents: a.amount !== undefined ? cents(a.amount) : cur?.amount_cents,
        period: a.period ?? cur?.period,
        resets: a.resets ?? cur?.resets ?? "calendar",
        memo: a.memo ?? cur?.memo ?? "",
      };
      if (!v.name || !v.amount_cents || !v.period)
        throw new Error("A new benefit needs card, name, amount and period");
      return logAndApply(
        db,
        "apply_wallet_change",
        "save_card_benefit",
        changedFields({ ...v, id: a.id }, a, { amount: "amount_cents" }),
        `${cur ? "Edit" : "Add"} card benefit ${v.name} ${fmt(v.amount_cents)} ${v.period}`,
        cur ?? undefined,
      );
    },
  }),
  save_benefit_use: defineTool({
    description:
      "Record or edit a use of a recurring card benefit. Refuses more than is left in that period. credit_id and transaction_id are set only when adding.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      id: id.optional().describe("credit_uses.id"),
      credit_id: id.optional().describe("card_credits.id. Required to add"),
      amount: dollars.positive().optional().describe("Dollars used. Required to add"),
      date: day.optional().describe("Default today"),
      transaction_id: id.optional().describe("Add only: the statement credit or purchase"),
    }),
    async run(db, { id: rowId, ...a }) {
      if (!rowId) return addBenefitUse(db, need(a, "benefit use", "credit_id", "amount"));
      addOnly(a, "credit_id", "transaction_id");
      return editRecord(db, "edit_benefit_use", { id: rowId, amount: a.amount, date: a.date });
    },
  }),
  add_inquiries: defineTool({
    description:
      "One or more hard inquiries. Each lender/date can have several bureaus. Adds missing records atomically, preserves existing matches; never uses a separate Supabase connection.",
    annotations: ADD,
    input: z.object({
      inquiries: z
        .array(
          z.object({
            date: day,
            lender: name,
            bureaus: z
              .array(z.enum(["experian", "equifax", "transunion"]))
              .min(1)
              .max(3)
              .refine((xs) => new Set(xs).size === xs.length, "Duplicate bureau"),
            card_id: id.nullable().default(null),
            memo: z.string().max(1000).default(""),
          }),
        )
        .min(1)
        .max(50),
    }),
    async run(db, a) {
      const rows = [];
      const lines = [];
      for (const i of a.inquiries) {
        const card = i.card_id
          ? must(await db.from("cards").select("name").eq("id", i.card_id).single())
          : null;
        for (const bureau of i.bureaus)
          rows.push({
            date: i.date,
            bureau,
            card_id: i.card_id,
            card_name: i.lender,
            memo: i.memo,
          });
        lines.push(
          `${i.date} | ${i.lender}${card ? ` (${card.name})` : ""} | ${i.bureaus.join(", ")}${i.memo ? ` | ${i.memo}` : ""}`,
        );
      }
      return logAndApply(
        db,
        "apply_review_change",
        "add_inquiries",
        { rows },
        `Add missing inquiries (${rows.length} bureau records):\n${lines.join("\n")}\nExisting exact records are kept, not duplicated.`,
      );
    },
  }),
  edit_inquiry: defineTool({
    description: "Edit an existing credit inquiry, including date, bureau, card and note.",
    annotations: WRITE,
    input: z.object({
      id,
      date: day.optional(),
      bureau: z.enum(["experian", "equifax", "transunion"]).optional(),
      card_id: id.nullable().optional(),
      card_name: text.nullable().optional(),
      memo: text.optional(),
    }),
    run: (db, a) => editRecord(db, "edit_inquiry", a),
  }),
  save_points: defineTool({
    description:
      "Set points balances (absolute, including zero), expiry dates, or rename a program. Several programs in one call can only set balances. Look up existing names first so no duplicate program is created.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      programs: z
        .array(
          z.object({
            program: name.describe("Exact name; created if new"),
            balance: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
            expires_on: day.nullable().optional(),
            rename: name.optional(),
          }),
        )
        .min(1)
        .max(50)
        .refine(
          (xs) => new Set(xs.map((x) => x.program.toLowerCase())).size === xs.length,
          "Duplicate program",
        ),
    }),
    async run(db, { programs }) {
      if (
        programs.every(
          (p) => p.balance !== undefined && p.expires_on === undefined && p.rename === undefined,
        )
      )
        return setPointsBalances(db, pointsBalances.parse({ programs }));
      if (programs.length > 1)
        throw new Error(
          "Several programs in one call can only set balances; change an expiry or name one program at a time",
        );
      const [{ program, balance, expires_on, rename }] = programs;
      const matches = must(
        await db.from("points_programs").select("*").ilike("name", likeEscape(program)),
      );
      if (matches.length > 1)
        throw new Error(`Several programs match ${program}; resolve duplicate names first`);
      const before = (matches[0] ?? null) as unknown as Row | null;
      if (!before && rename) throw new Error(`No points program named ${program}`);
      return saveRow(
        db,
        "save_points",
        "points_programs",
        `points program ${program}`,
        before,
        defined({ name: before ? rename : program, balance, expires_on }),
        balance === undefined ? {} : { balance_updated_at: new Date().toISOString() },
      );
    },
  }),
};

async function addBenefitUse(
  db: Db,
  a: { credit_id: string; amount: number; date?: string; transaction_id?: string },
) {
  const day = a.date ?? today(),
    amount_cents = cents(a.amount);
  const left = await benefitRemaining(db, a.credit_id, day);
  if (amount_cents > left)
    throw new Error(`Only ${fmt(left)} of that benefit is left in that period`);
  if (a.transaction_id) await findTransaction(db, a.transaction_id);
  return logAndApply(
    db,
    "apply_wallet_change",
    "record_benefit_use",
    { ...a, date: day, amount_cents },
    `Use ${fmt(amount_cents)} of a card benefit on ${day}`,
  );
}

export const pointsBalances = z.object({
  programs: z
    .array(
      z.object({
        program: name,
        balance: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      }),
    )
    .min(1)
    .max(50)
    .refine(
      (xs) => new Set(xs.map((x) => x.program.toLowerCase())).size === xs.length,
      "Duplicate program",
    ),
});
async function setPointsBalances(db: Db, a: z.infer<typeof pointsBalances>) {
  const existing = must(await db.from("points_programs").select("*").order("name"));
  const programs = a.programs.map((p) => {
    const matches = existing.filter((x) => x.name.toLowerCase() === p.program.toLowerCase());
    if (matches.length > 1)
      throw new Error(`Several programs match ${p.program}; resolve duplicate names first`);
    const prior = matches[0];
    return { ...p, program: prior?.name ?? p.program, id: prior?.id, before: prior ?? null };
  });
  return logAndApply(
    db,
    "apply_review_change",
    "update_points_balances",
    { programs },
    `Set absolute points balances:\n${programs.map((p) => `${p.program}: ${p.before?.balance.toLocaleString("en-US") ?? "(new)"} → ${p.balance.toLocaleString("en-US")}`).join("\n")}\nExisting expiry dates are unchanged.`,
  );
}

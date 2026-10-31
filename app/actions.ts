"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { z } from "zod";
import type { Result } from "@/components/form";
import { googleEnabled, safeNext } from "@/lib/auth";
import { applyBulkTransactions, type BulkTransactionInput } from "@/lib/bulk-transactions";
import { defaultCardColor, validCardColor } from "@/lib/card-colors";
import { saveEditor } from "@/lib/editor-save";
import { toCents } from "@/lib/money";
import { paymentSchemas } from "@/lib/payments";
import { NOT_REPAYMENT } from "@/lib/reimburse";
import { searchPayments } from "@/lib/repayments";
import { db, likeEscape, must, mustTouch, type Db } from "@/lib/supabase";
import * as w from "@/lib/writes";

async function run(fn: (db: Db) => Promise<unknown>, pages?: string[]): Promise<Result> {
  let result: unknown;
  try {
    result = await fn(await db());
  } catch (e) {
    unstable_rethrow(e);
    return { error: (e as Error).message };
  }
  if (pages) pages.forEach((path) => revalidatePath(path, "page"));
  else revalidatePath("/", "layout");
  return result && typeof result === "object" && "saved" in result ? (result as Result) : undefined;
}
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const opt = (fd: FormData, k: string) => str(fd, k) || null;
const cents = (fd: FormData, k: string) => (str(fd, k) ? toCents(str(fd, k)) : 0);
const num = (s: string) => {
  const n = Number(s.replace(/[,\s]/g, ""));
  if (!Number.isFinite(n)) throw new Error(`Not a number: "${s}"`);
  return n;
};
const signed = (fd: FormData, k: string, positiveFlag: string) =>
  Math.abs(cents(fd, k)) * (fd.get(positiveFlag) ? 1 : -1);

// --- auth -------------------------------------------------------------------

export async function signOut() {
  await (await db()).auth.signOut();
  redirect("/login");
}

export async function signIn(fd: FormData): Promise<Result> {
  if (await googleEnabled()) return { error: "Use Continue with Google." };
  const { error } = await (
    await db()
  ).auth.signInWithPassword({ email: str(fd, "email"), password: str(fd, "password") });
  if (error) return { error: error.message };
  redirect(safeNext(str(fd, "next")));
}

export async function signInGoogle(fd: FormData): Promise<Result> {
  if (!(await googleEnabled())) return { error: "Google sign-in is not configured yet." };
  if (process.env.NODE_ENV === "production" && !process.env.APP_URL)
    throw new Error("APP_URL is not set. Set it to the public address of this app.");
  const h = await headers();
  const host = h.get("host");
  const origin =
    process.env.NODE_ENV === "production"
      ? process.env.APP_URL
      : `http://${host === "127.0.0.1:3000" ? host : "localhost:3000"}`;
  const callback = new URL("/auth/callback", origin);
  callback.searchParams.set("next", safeNext(str(fd, "next")));
  const { data, error } = await (
    await db()
  ).auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: callback.toString(), queryParams: { prompt: "select_account" } },
  });
  if (error || !data.url) return { error: error?.message ?? "Could not start Google sign-in." };
  redirect(data.url);
}

// Link money that came back (someone paying you back, a refund, a trade-in) to the purchase it pays back.
export async function linkPurchase(fd: FormData) {
  return run((db) =>
    w.updateTransaction(db, str(fd, "id"), {
      refund_of: z.string().uuid("Pick a purchase").parse(str(fd, "purchase")),
      refund_kind: z.enum(["reimbursement", "refund", "credit"]).parse(str(fd, "kind")),
    }),
  );
}

// Spending drill-down and quick sort: change category and/or note without leaving the list (absent fields stay as they are).
export async function quickEdit(fd: FormData) {
  return run(
    async (db) => {
      z.uuid().parse(str(fd, "id"));
      return saveEditor(db, "transactions", fd, (fd) => ({
        ...(fd.has("memo") && str(fd, "memo") ? { memo: str(fd, "memo") } : {}),
        ...(fd.has("category") ? { category: opt(fd, "category") } : {}),
        ...(fd.has("note") ? { note: opt(fd, "note") } : {}),
      }));
    },
    ["/", "/spending", "/t/[id]", "/credits"],
  );
}

export async function bulkTransactionAction(input: BulkTransactionInput): Promise<Result> {
  return run(
    (db) => applyBulkTransactions(db, input),
    input.action === "delete" ? undefined : ["/", "/spending", "/t/[id]"],
  );
}

// --- people -----------------------------------------------------------------

export async function addIou(fd: FormData) {
  return run(async (db) =>
    w.addIou(db, {
      person_id: str(fd, "person_id") || (await w.ensureNamed(db, "people", str(fd, "person"))),
      amount_cents: signed(fd, "amount", "owes_me"),
      memo: str(fd, "memo"),
      date: opt(fd, "date") ?? undefined,
      transaction_id: opt(fd, "transaction_id"),
      pledge: fd.get("pledge") === "on",
    }),
  );
}

export async function deleteIou(fd: FormData) {
  return run(async (db) => {
    const removed = must(
      await db.from("ious").delete().eq("id", str(fd, "id")).select("person_id").single(),
    );
    if (fd.get("person_page")) {
      const remaining = must(
        await db.from("person_balances").select("id").eq("id", removed.person_id),
      );
      if (!remaining.length) {
        revalidatePath("/", "layout");
        redirect("/people");
      }
    }
  });
}

// "Payments to match" stops suggesting a payment tagged "not a repayment"; removing the tag brings it back.
export async function dismissMatch(fd: FormData) {
  return run(
    async (db) => {
      const id = z.string().uuid().parse(str(fd, "id"));
      const { tags } = must(await db.from("transactions").select("tags").eq("id", id).single());
      must(
        await db
          .from("transactions")
          .update({ tags: [...new Set([...(tags ?? []), NOT_REPAYMENT])] })
          .eq("id", id),
      );
    },
    ["/people"],
  );
}

export async function settleUp(fd: FormData) {
  // Cash is explicit; a blank payment forgives the balance. The shown balance guards against a stale page.
  return run((db) =>
    w.settleUp(
      db,
      str(fd, "person_id"),
      str(fd, "transaction_id") === "cash" ? null : opt(fd, "transaction_id"),
      str(fd, "balance") ? Number(str(fd, "balance")) : undefined,
      str(fd, "transaction_id") === "cash",
    ),
  );
}

export async function recordPayment(fd: FormData) {
  const mode = str(fd, "source");
  if (!["bank", "cash", "forgive"].includes(mode)) return { error: "Choose a payment method" };
  if (mode === "bank" && !str(fd, "transaction_id"))
    return { error: "Pick the payment, or choose cash or forgive" };
  return run((db) =>
    w.recordPayment(db, {
      person_id: str(fd, "person_id"),
      purchases: fd.getAll("purchase").map(String),
      amount_cents: cents(fd, "amount"),
      memo: str(fd, "memo"),
      transaction_id: mode === "bank" ? str(fd, "transaction_id") : null,
      cash: mode === "cash",
      expected_balance: str(fd, "balance") ? Number(str(fd, "balance")) : undefined,
    }),
  );
}

export async function findPayments(q: string) {
  return searchPayments(await db(), q);
}

export async function renameAccount(fd: FormData) {
  return run((db) =>
    saveEditor(db, "accounts", fd, (fd) => {
      const name = str(fd, "name");
      if (!name) throw new Error("Name can't be empty");
      return { name };
    }),
  );
}

// --- investments ------------------------------------------------------------

export async function saveHolding(fd: FormData) {
  return run((db) =>
    saveEditor(db, "holdings", fd, (fd) => {
      return {
        account_id: str(fd, "account_id"),
        symbol: str(fd, "symbol").toUpperCase(),
        description: str(fd, "description"),
        shares: str(fd, "shares") ? num(str(fd, "shares")) : null,
        cost_basis_cents: str(fd, "cost_basis") ? toCents(str(fd, "cost_basis")) : null,
        market_value_cents: str(fd, "market_value") ? toCents(str(fd, "market_value")) : null,
      };
    }),
  );
}

export async function deleteHolding(fd: FormData) {
  return run(async (db) =>
    mustTouch(await db.from("holdings").delete().eq("id", str(fd, "id")).select("id"), "holding"),
  );
}

// --- cards, credits, inquiries ---------------------------------------------

export async function saveCard(fd: FormData) {
  return run((db) =>
    saveEditor(db, "cards", fd, (fd) => {
      const color = str(fd, "color") || defaultCardColor(str(fd, "name"));
      if (!validCardColor(color))
        throw new Error("Enter a hex color such as #6C8FD0 (six hexadecimal digits).");
      const bonus = str(fd, "bonus_points");
      const bonus_points = bonus ? Math.abs(Math.round(num(bonus))) : null;
      if (bonus_points !== null && !Number.isSafeInteger(bonus_points))
        throw new Error("Bonus points must be a safe whole number");
      return {
        name: str(fd, "name"),
        account_id: opt(fd, "account_id"),
        annual_fee_cents: str(fd, "annual_fee") ? Math.abs(cents(fd, "annual_fee")) : null,
        memo: str(fd, "memo"),
        fee_date: opt(fd, "fee_date"),
        open_date: opt(fd, "open_date"),
        closed_on: opt(fd, "closed_on"),
        color,
        bonus_points,
        bonus_program: str(fd, "bonus_program"),
        bonus_on: opt(fd, "bonus_on"),
        bonus_min_spend_cents: str(fd, "bonus_min_spend")
          ? Math.abs(cents(fd, "bonus_min_spend"))
          : null,
        bonus_deadline: opt(fd, "bonus_deadline"),
      };
    }),
  );
}

// Edit only these fields; IDs and linked transactions stay on the original records.
async function editExisting(
  db: Db,
  table: Parameters<typeof saveEditor>[1],
  fd: FormData,
  build: Parameters<typeof saveEditor>[3],
) {
  if (!str(fd, "id")) throw new Error("That record no longer exists");
  return saveEditor(db, table, fd, build);
}

export async function editInquiry(fd: FormData) {
  return run((db) =>
    editExisting(db, "inquiries", fd, (data) => ({
      date: z.iso.date().parse(str(data, "date")),
      bureau: z.enum(["experian", "equifax", "transunion"]).parse(str(data, "bureau")),
      card_id: opt(data, "card_id"),
      card_name: opt(data, "card_name"),
      memo: str(data, "memo"),
    })),
  );
}

export async function editPerson(fd: FormData) {
  return run((db) =>
    editExisting(db, "people", fd, (data) => ({
      name: z.string().trim().min(1).max(200).parse(str(data, "name")),
    })),
  );
}

export async function editIou(fd: FormData) {
  return run((db) =>
    editExisting(db, "ious", fd, (data) => {
      const amount_cents = cents(data, "amount");
      if (!amount_cents) throw new Error("Amount must not be zero");
      return { amount_cents, date: z.iso.date().parse(str(data, "date")), memo: str(data, "memo") };
    }),
  );
}

export async function addInquiry(fd: FormData) {
  return run(async (db) => {
    // one field: a name that matches a card (any case) links to it, anything else is kept as typed
    const name = str(fd, "card_name");
    const [card] = name
      ? must(await db.from("cards").select("id, name").ilike("name", likeEscape(name)).limit(1))
      : [];
    const lender = card?.name ?? name;
    // add_inquiries skips an exact repeat without saying so; say so here
    let same = db
      .from("inquiries")
      .select("id")
      .eq("date", str(fd, "date"))
      .eq("bureau", str(fd, "bureau"))
      .ilike("card_name", likeEscape(lender));
    same = card ? same.eq("card_id", card.id) : same.is("card_id", null);
    if (lender && must(await same.limit(1)).length)
      throw new Error(
        "That inquiry is already recorded (same lender, bureau and date). Edit it instead.",
      );
    must(
      await db.rpc("add_inquiries", {
        rows: [
          {
            date: str(fd, "date"),
            bureau: str(fd, "bureau"),
            card_id: card?.id ?? null,
            card_name: lender,
            memo: str(fd, "memo"),
          },
        ],
      }),
    );
  });
}

export async function deleteInquiry(fd: FormData) {
  return run(async (db) =>
    mustTouch(await db.from("inquiries").delete().eq("id", str(fd, "id")).select("id"), "inquiry"),
  );
}

// --- points -----------------------------------------------------------------

export async function removeRecord(fd: FormData) {
  const result = await run(async (db) => {
    const table = str(fd, "table");
    if (
      ![
        "points_programs",
        "cards",
        "people",
        "subscriptions",
        "card_credits",
        "credit_uses",
        "trips",
        "trip_items",
      ].includes(table)
    )
      throw new Error("Unsupported item");
    const { error } = await db
      .from(table as "trips")
      .delete()
      .eq("id", str(fd, "id"));
    if (error)
      throw new Error(
        error.code === "23503"
          ? "This item still has linked records. Remove or reassign them first."
          : error.message,
      );
  });
  // deleting from the item's own page goes back to its list, since the page no longer exists
  if (!result && str(fd, "next")) redirect(safeNext(str(fd, "next")));
  return result;
}

// Payment records track actions taken with the issuer; they never initiate a transfer.
export async function saveCardStatement(fd: FormData) {
  return run((db) =>
    saveEditor(db, "card_statements", fd, (fd) => {
      const a = paymentSchemas.save_card_statement.parse({
        id: str(fd, "id") || undefined,
        account_id: str(fd, "account_id"),
        closes_on: str(fd, "closes_on"),
        due_on: str(fd, "due_on"),
        balance: toCents(str(fd, "balance")) / 100,
        autopay: str(fd, "autopay"),
        memo: str(fd, "memo"),
      });
      return {
        account_id: a.account_id,
        closes_on: a.closes_on,
        due_on: a.due_on,
        balance_cents: toCents(String(a.balance)),
        autopay: a.autopay,
        memo: a.memo,
      };
    }),
  );
}

export async function saveCardPayment(fd: FormData) {
  return run((db) =>
    saveEditor(db, "card_payments", fd, (fd) => {
      const a = paymentSchemas.save_card_payment.parse({
        id: str(fd, "id") || undefined,
        statement_id: str(fd, "statement_id"),
        amount: toCents(str(fd, "amount")) / 100,
        scheduled_on: str(fd, "scheduled_on"),
        scheduled: fd.get("scheduled") === "on",
        funding_account_id: opt(fd, "funding_account_id"),
        card_transaction_id: opt(fd, "card_transaction_id"),
        bank_transaction_id: opt(fd, "bank_transaction_id"),
        memo: str(fd, "memo"),
      });
      return {
        statement_id: a.statement_id,
        amount_cents: toCents(String(a.amount)),
        scheduled_on: a.scheduled_on,
        scheduled: a.scheduled,
        funding_account_id: a.funding_account_id,
        card_transaction_id: a.card_transaction_id,
        bank_transaction_id: a.bank_transaction_id,
        memo: a.memo,
      };
    }),
  );
}

export async function deleteCardPayment(fd: FormData) {
  return run(async (db) =>
    mustTouch(
      await db.from("card_payments").delete().eq("id", str(fd, "id")).select("id"),
      "payment record",
    ),
  );
}

export async function deleteCardStatement(fd: FormData) {
  return run(async (db) => {
    const { error } = await db.from("card_statements").delete().eq("id", str(fd, "id"));
    if (error)
      throw new Error(
        error.code === "23503" ? "Remove this statement’s payment records first" : error.message,
      );
  });
}

export async function saveSubscription(fd: FormData) {
  return run((db) =>
    saveEditor(db, "subscriptions", fd, (fd) => {
      const name = z.string().trim().min(1, "Enter a name").max(200).parse(str(fd, "name"));
      const interval = z.enum(["monthly", "yearly"]).parse(str(fd, "interval"));
      const amount_cents = toCents(str(fd, "amount"));
      if (!Number.isSafeInteger(amount_cents * 12) || amount_cents < 0)
        throw new Error("Enter a nonnegative price");
      return {
        name,
        amount_cents,
        interval,
        match: str(fd, "match"),
        cancelled_on: opt(fd, "cancelled_on"),
      };
    }),
  );
}

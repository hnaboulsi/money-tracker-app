"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { z } from "zod";
import type { Result } from "@/components/form";
import { googleEnabled, safeNext } from "@/lib/auth";
import { applyBulkTransactions, type BulkTransactionInput } from "@/lib/bulk-transactions";
import { defaultCardColor, validCardColor } from "@/lib/card-colors";
import { saveCategorySplits } from "@/lib/category-split-store";
import { splitError, type CategoryAllocation } from "@/lib/category-splits";
import { saveEditor } from "@/lib/editor-save";
import { fmt, toCents, today } from "@/lib/money";
import { OWNER_NAME } from "@/lib/owner";
import { paymentSchemas } from "@/lib/payments";
import { NOT_REPAYMENT } from "@/lib/reimburse";
import { searchPayments } from "@/lib/repayments";
import { db, likeEscape, must, mustTouch, type Db } from "@/lib/supabase";
import { runTrackerTool } from "@/lib/mcp/tools";
import { benefitRemaining } from "@/lib/wallet";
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
const nonZero = (c: number) => {
  if (!c) throw new Error("Amount must not be zero");
  return c;
};
const datedCategory = (fd: FormData) => {
  const category = opt(fd, "expense_category");
  if (category && !str(fd, "used_on"))
    throw new Error("To count this in spending, add the date it was used");
  return category;
};
// Optional estimate of money spent only because the credit was there; blank clears it. It may be more than the credit used.
const avoidable = (fd: FormData) => {
  if (!str(fd, "avoidable_premium")) return null;
  const c = cents(fd, "avoidable_premium");
  if (c < 0) throw new Error("The extra amount can't be negative");
  return c;
};
const num = (s: string) => {
  const n = Number(s.replace(/[,\s]/g, ""));
  if (!Number.isFinite(n)) throw new Error(`Not a number: "${s}"`);
  return n;
};
const signed = (fd: FormData, k: string, positiveFlag: string) =>
  Math.abs(cents(fd, k)) * (fd.get(positiveFlag) ? 1 : -1);

export async function resolveSyncMatch(fd: FormData) {
  return run(async (db) => {
    const review = z.string().uuid().parse(str(fd, "review"));
    const candidate = opt(fd, "candidate");
    if (candidate) z.string().uuid().parse(candidate);
    must(await db.rpc("resolve_sync_match", { p_review: review, p_candidate: candidate }));
  });
}

export async function dismissPendingSyncMatch(fd: FormData) {
  return run(async (db) => {
    const review = z.string().uuid().parse(str(fd, "review"));
    must(await db.rpc("dismiss_pending_sync_match", { p_review: review }));
  });
}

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

// --- transactions -----------------------------------------------------------

export type QuickAdd = {
  memo: string;
  amount: string;
  income: boolean;
  date: string;
  account_id: string;
  category?: string;
  note?: string;
  person?: string;
  personAmount?: string;
};

export async function quickAdd(q: QuickAdd): Promise<Result> {
  return run(async (db) => {
    const amount_cents = Math.abs(toCents(q.amount)) * (q.income ? 1 : -1);
    const ious = q.person?.trim()
      ? [
          {
            person_id: await w.ensureNamed(db, "people", q.person),
            amount_cents: toCents(q.personAmount || String(Math.abs(amount_cents) / 200)),
          },
        ]
      : [];
    await w.addTransaction(db, {
      account_id: q.account_id,
      amount_cents,
      memo: q.memo,
      date: q.date,
      category: q.category,
      note: q.note,
      ious,
    });
  });
}

export async function setTransactionSplits(
  id: string,
  allocations: CategoryAllocation[],
  before: CategoryAllocation[],
  amount_cents: number,
): Promise<{ error?: string; allocations?: CategoryAllocation[] }> {
  try {
    const saved = await saveCategorySplits(await db(), id, allocations, before, amount_cents);
    for (const path of ["/", "/spending", "/investments", "/t/[id]"]) revalidatePath(path, "page");
    return { allocations: saved.allocations };
  } catch (e) {
    unstable_rethrow(e);
    return { error: splitError(e) };
  }
}

export async function updateTxn(fd: FormData) {
  return run((db) =>
    saveEditor(db, "transactions", fd, (fd) => ({
      memo: str(fd, "memo"),
      category: opt(fd, "category"),
      spending_type: str(fd, "spending_type") || "auto",
      note: opt(fd, "note"),
      date: str(fd, "date"),
      amount_cents: nonZero(toCents(str(fd, "amount"))),
      account_id: str(fd, "account_id"),
      // the refund link has its own Link/Unlink buttons; an editor autosave must never clear it
      refund_of: fd.has("refund_of") ? opt(fd, "refund_of") : undefined,
    })),
  );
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

export async function unlinkPurchase(fd: FormData) {
  return run((db) =>
    w.updateTransaction(db, str(fd, "id"), { refund_of: null, refund_kind: null }),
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

// Remove an empty account (no transactions); accounts with history can only be hidden.
export async function removeAccount(fd: FormData) {
  return run(async (db) =>
    must(await db.rpc("remove_tracker_item", { kind: "account", item_name: str(fd, "name") })),
  );
}

export async function saveSettings(fd: FormData) {
  return run((db) =>
    saveEditor(
      db,
      "app_settings",
      fd,
      (fd) =>
        fd.get("_setting") === "show_completed_followups"
          ? { show_completed_followups: fd.has("show_completed_followups") }
          : { refunds_in_purchase_month: fd.has("refunds_in_purchase_month") },
      "id",
      true,
    ),
  );
}

export async function deleteTxn(fd: FormData) {
  return run(async (db) => {
    const { data, error } = await db
      .from("transactions")
      .delete()
      .eq("id", str(fd, "id"))
      .select("id");
    if (error)
      throw new Error(
        error.code === "23503" ? "Remove its IOUs, refunds and links first" : error.message,
      );
    if (!data?.length) throw new Error("That transaction no longer exists");
    revalidatePath("/", "layout");
    redirect("/");
  });
}

export async function undoMatch(fd: FormData) {
  // same single-transaction path as MCP, so a failure never leaves the entry half split
  return run((db) => runTrackerTool(db, "undo_match", { id: str(fd, "id") }));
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

// One incoming payment (or cash) repays part of one purchase or several (fields "pay:<purchase id>" in dollars).
// "source" picks the payment, or "cash"; without it the payment is the transaction page's own "id".
export async function recordRepayment(fd: FormData) {
  return run(async (db) => {
    const allocations = [...fd.entries()]
      .filter(([k, v]) => k.startsWith("pay:") && String(v).trim() && toCents(String(v)) > 0)
      .map(([k, v]) => ({ purchase_id: k.slice(4), amount: toCents(String(v)) / 100 }));
    if (!allocations.length) throw new Error("Enter an amount for at least one purchase");
    const source = str(fd, "source") || str(fd, "id");
    return runTrackerTool(
      db,
      "record_repayment",
      source === "cash"
        ? { cash: true, person: str(fd, "person"), allocations }
        : { payment_id: source, person: str(fd, "person"), allocations },
    );
  });
}

export async function restoreArchived(fd: FormData) {
  return run(async (db) => must(await db.rpc("restore_archived", { archive_id: str(fd, "id") })));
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

// --- accounts and sync ------------------------------------------------------

export async function saveAccount(fd: FormData) {
  return run((db) =>
    saveEditor(db, "accounts", fd, (fd) => {
      return {
        name: str(fd, "name"),
        kind: str(fd, "kind"),
        last4: opt(fd, "last4"),
        sync_start: opt(fd, "sync_start"),
        include_pending: fd.get("include_pending") === "on",
        hidden: fd.get("hidden") === "on",
        externally_paid: fd.get("externally_paid") === "on",
        simplefin_id: opt(fd, "simplefin_id"),
      };
    }),
  );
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

export async function saveFlight(fd: FormData) {
  return run(
    (db) =>
      saveEditor(db, "flights", fd, (fd) => {
        const money = (k: string) => (str(fd, k) ? Math.abs(toCents(str(fd, k))) : 0);
        const maybeMoney = (k: string) => (str(fd, k) ? Math.abs(toCents(str(fd, k))) : null);
        const row = {
          date: str(fd, "date"),
          status: str(fd, "status") === "cancelled" ? "cancelled" : "flown",
          route: str(fd, "route"),
          airlines: str(fd, "airlines"),
          refs: str(fd, "refs"),
          program: str(fd, "program"),
          points: str(fd, "points")
            ? Math.abs(Math.round(Number(str(fd, "points").replace(/,/g, ""))))
            : null,
          cash_cents: money("cash"),
          refunded_cents: money("refunded"),
          credits_used: str(fd, "credits_used"),
          passengers: str(fd, "passengers"),
          memo: str(fd, "memo"),
          needs_review: fd.get("needs_review") === "on",
          cabin: opt(fd, "cabin"),
          kind: fd.get("hotel") === "on" ? "hotel" : "flight",
          fare_cents: maybeMoney("fare"),
          extras_cents: money("extras"),
          my_cost_cents: maybeMoney("my_cost"),
          rebooked_from: opt(fd, "rebooked_from"),
        };
        if (!row.date || !row.route) throw new Error("Date and route are required");
        if (row.points != null && !Number.isFinite(row.points))
          throw new Error("Points must be a number");
        return row;
      }),
    ["/points"],
  );
}

// Travel credits: value an issuer holds for you after a cancellation, repricing, goodwill or purchase; uses record where it went.
export async function saveTravelCredit(fd: FormData) {
  return run((db) =>
    saveEditor(db, "travel_credits", fd, (fd) => {
      const issuer = str(fd, "issuer"),
        amount_cents = Math.abs(cents(fd, "amount"));
      if (!issuer || !amount_cents) throw new Error("Issuer and amount are required");
      const type = str(fd, "type") || "travel";
      const expires_on = opt(fd, "expires_on"),
        expiry_status = z
          .enum(["unknown", "no_expiration", "expired"])
          .parse(str(fd, "expiry_status") || "unknown");
      if (expiry_status === "no_expiration" && expires_on)
        throw new Error("Clear the expiration date when the credit does not expire");
      if (!["travel", "gift_card", "store_credit", "promo"].includes(type))
        throw new Error("Unknown credit type");
      return {
        issuer,
        owner: str(fd, "owner") || OWNER_NAME,
        document: str(fd, "document"),
        kind: str(fd, "kind") || (type === "travel" ? "cancellation" : "purchased"),
        amount_cents,
        cost_cents: str(fd, "cost") ? Math.abs(cents(fd, "cost")) : null,
        issued_on: opt(fd, "issued_on"),
        expires_on,
        from_flight_id: opt(fd, "from_flight_id"),
        memo: str(fd, "memo"),
        type,
        name: str(fd, "name"),
        restrictions: str(fd, "restrictions"),
        trip_id: opt(fd, "trip_id"),
        expiry_status,
        card_id: opt(fd, "card_id"),
      };
    }),
  );
}

export async function deleteTravelCredit(fd: FormData) {
  return run(async (db) =>
    mustTouch(
      await db.from("travel_credits").delete().eq("id", str(fd, "id")).select("id"),
      "credit",
    ),
  );
}

// From a transaction's page: this charge bought that credit (gift card, purchased credit). Blank unlinks.
export async function linkCreditPurchase(fd: FormData) {
  return run(async (db) =>
    mustTouch(
      await db
        .from("travel_credits")
        .update({ transaction_id: opt(fd, "transaction_id") })
        .eq("id", str(fd, "credit_id"))
        .select("id"),
      "credit",
    ),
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

export async function editCreditUse(fd: FormData) {
  return run((db) =>
    editExisting(db, "travel_credit_uses", fd, (data) => {
      const amount_cents = cents(data, "amount");
      if (amount_cents <= 0) throw new Error("Amount must be positive");
      return {
        expense_category: datedCategory(data),
        amount_cents,
        used_on: opt(data, "used_on"),
        flight_id: opt(data, "flight_id"),
        trip_id: opt(data, "trip_id"),
        memo: str(data, "memo"),
        avoidable_premium_cents: avoidable(data),
      };
    }),
  );
}

export async function editBenefitUse(fd: FormData) {
  return run((db) =>
    editExisting(db, "credit_uses", fd, (data) => {
      const amount_cents = cents(data, "amount"),
        date = z.iso.date().parse(str(data, "date"));
      if (amount_cents <= 0) throw new Error("Amount must be positive");
      return { amount_cents, date };
    }),
  );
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

export async function editFollowup(fd: FormData) {
  return run((db) =>
    editExisting(db, "followups", fd, (data) => {
      const expected_cents = cents(data, "amount");
      if (expected_cents <= 0) throw new Error("Expected amount must be positive");
      return {
        expected_cents,
        due_on: z.iso.date().parse(str(data, "due_on")),
        memo: str(data, "memo"),
      };
    }),
  );
}

// --- card benefits (recurring; kept apart from one-time credits) ---------------

export async function saveBenefit(fd: FormData) {
  return run((db) =>
    saveEditor(db, "card_credits", fd, (fd) => {
      const name = str(fd, "name"),
        amount_cents = Math.abs(cents(fd, "amount")),
        period = str(fd, "period") || "annual";
      if (!name || !amount_cents) throw new Error("Name and amount are required");
      if (!["monthly", "quarterly", "semiannual", "annual"].includes(period))
        throw new Error("Unknown period");
      return {
        card_id: str(fd, "card_id"),
        name,
        amount_cents,
        period,
        resets: str(fd, "resets") === "anniversary" ? "anniversary" : "calendar",
        memo: str(fd, "memo"),
      };
    }),
  );
}

export async function addBenefitUse(fd: FormData) {
  return run(async (db) => {
    const amount_cents = Math.abs(cents(fd, "amount")),
      date = str(fd, "date") || today();
    if (!amount_cents) throw new Error("Amount is required");
    const left = await benefitRemaining(db, str(fd, "credit_id"), date);
    if (amount_cents > left)
      throw new Error(`Only ${fmt(left)} of this benefit is left in that period`);
    must(
      await db.from("credit_uses").insert({ credit_id: str(fd, "credit_id"), date, amount_cents }),
    );
  });
}

// --- trips --------------------------------------------------------------------

export async function saveTrip(fd: FormData) {
  return run((db) =>
    saveEditor(db, "trips", fd, (fd) => {
      const name = str(fd, "name");
      if (!name) throw new Error("Name is required");
      const starts_on = opt(fd, "starts_on"),
        ends_on = opt(fd, "ends_on");
      if (starts_on && ends_on && ends_on < starts_on)
        throw new Error("The trip ends before it starts");
      return {
        name,
        destination: str(fd, "destination"),
        starts_on,
        ends_on,
        cancelled: fd.get("cancelled") === "on",
        memo: str(fd, "memo"),
      };
    }),
  );
}

export async function saveTripItem(fd: FormData) {
  return run((db) =>
    saveEditor(db, "trip_items", fd, (fd) => {
      const title = str(fd, "title"),
        starts_on = str(fd, "starts_on"),
        ends_on = opt(fd, "ends_on");
      if (!title || !starts_on) throw new Error("Title and date are required");
      if (ends_on && ends_on < starts_on) throw new Error("It ends before it starts");
      const kind = str(fd, "kind");
      if (!["hotel", "car", "train", "activity", "other"].includes(kind))
        throw new Error("Unknown kind");
      const points = str(fd, "points") ? Math.abs(Math.round(num(str(fd, "points")))) : null;
      return {
        trip_id: str(fd, "trip_id"),
        kind,
        title,
        starts_on,
        start_time: opt(fd, "start_time"),
        ends_on,
        confirmation: str(fd, "confirmation"),
        address: str(fd, "address"),
        memo: str(fd, "memo"),
        cash_cents: str(fd, "cash") ? Math.abs(cents(fd, "cash")) : null,
        points,
        program: str(fd, "program"),
        transaction_id: opt(fd, "transaction_id"),
      };
    }),
  );
}

// Attach a flight from the flight log to a trip, or detach it (blank trip). The flight itself is unchanged.
export async function setFlightTrip(fd: FormData) {
  return run(async (db) =>
    mustTouch(
      await db
        .from("flights")
        .update({ trip_id: opt(fd, "trip_id") })
        .eq("id", str(fd, "flight_id"))
        .select("id"),
      "flight",
    ),
  );
}

// Link or unlink one transaction on a trip (from the transaction's page or the trip's).
export async function setTripTransaction(fd: FormData) {
  return run(async (db) => {
    const id = str(fd, "transaction_id"),
      trip = str(fd, "trip_id");
    must(
      await db.rpc("set_trip_transactions", {
        p_trip: trip,
        p_add: fd.get("remove") ? [] : [id],
        p_remove: fd.get("remove") ? [id] : [],
      }),
    );
  });
}

export async function addCreditUse(fd: FormData) {
  return run(async (db) => {
    const amount_cents = Math.abs(cents(fd, "amount"));
    if (!amount_cents) throw new Error("Amount is required");
    must(
      await db.from("travel_credit_uses").insert({
        expense_category: datedCategory(fd),
        credit_id: str(fd, "credit_id"),
        flight_id: opt(fd, "flight_id"),
        trip_id: opt(fd, "trip_id"),
        amount_cents,
        used_on: opt(fd, "used_on"),
        memo: str(fd, "memo"),
        avoidable_premium_cents: avoidable(fd),
      }),
    );
  });
}

export async function deleteCreditUse(fd: FormData) {
  return run(
    async (db) =>
      mustTouch(
        await db.from("travel_credit_uses").delete().eq("id", str(fd, "id")).select("id"),
        "credit use",
      ),
    ["/points"],
  );
}

export async function deleteFlight(fd: FormData) {
  return run(async (db) =>
    mustTouch(await db.from("flights").delete().eq("id", str(fd, "id")).select("id"), "flight"),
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

export async function saveProgram(fd: FormData) {
  return run((db) =>
    saveEditor(db, "points_programs", fd, (fd) => {
      const balance = str(fd, "balance") ? num(str(fd, "balance")) : 0;
      if (!Number.isSafeInteger(balance) || balance < 0)
        throw new Error("Balance must be a whole, nonnegative number");
      const name = str(fd, "name");
      if (!name) throw new Error("Name is required");
      return { name, balance, expires_on: opt(fd, "expires_on") };
    }),
  );
}

// --- spending review --------------------------------------------------------

export async function trackExpected(fd: FormData) {
  return run(async (db) =>
    must(
      await db.from("followups").insert({
        refund_kind: z.enum(["refund", "reimbursement"]).parse(str(fd, "refund_kind") || "refund"),
        purchase_id: str(fd, "purchase_id"),
        expected_cents: cents(fd, "amount"),
        due_on: str(fd, "due_on"),
        memo: str(fd, "memo"),
      }),
    ),
  );
}

export async function reconcileReceipt(fd: FormData) {
  return run(async (db) =>
    must(
      await db.rpc("reconcile_followup", {
        followup: str(fd, "followup_id"),
        receipt: str(fd, "transaction_id"),
      }),
    ),
  );
}

export async function closeFollowup(fd: FormData) {
  return run(async (db) =>
    mustTouch(
      await db
        .from("followups")
        .update({ closed: str(fd, "closed") !== "false" })
        .eq("id", str(fd, "id"))
        .select("id"),
      "expected refund",
    ),
  );
}

export async function undoReceipt(fd: FormData) {
  return run(async (db) =>
    must(
      await db.rpc("unlink_followup_receipt", {
        followup: str(fd, "followup_id"),
        receipt: str(fd, "transaction_id"),
      }),
    ),
  );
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

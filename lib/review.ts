import type { BalanceDrift } from "./sync/balances";
import { lastSuccessfulSync } from "./sync-status";
import { all, must, type Db } from "./supabase";
import { addDays, today } from "./money";
import { paymentWorkflow } from "./payments";
import { paymentsToMatch } from "./reimburse";
import { linkSuggestions } from "./link-suggest";

export async function reviewMoney(db: Db) {
  const now = today();
  const [followups, uncategorized, sync, recent, cardPayments, overRefunded, toMatch] =
    await Promise.all([
      all((f, t) =>
        db
          .from("followup_status")
          .select("*")
          .eq("closed", false)
          .order("due_on")
          .order("id")
          .range(f, t),
      ),
      all((f, t) =>
        db
          .from("uncategorized_transactions")
          .select(
            "id,date,memo,display_name,description,account_id,amount_cents,category,note,spending_type",
          )
          .order("date", { ascending: false })
          .order("id")
          .range(f, t),
      ),
      syncHealth(db),
      all((f, t) =>
        db
          .from("transactions")
          .select("id, account_id, date, memo, description, amount_cents")
          .lt("amount_cents", 0)
          .eq("pending", false)
          .eq("stale", false)
          .gte("date", addDays(now, -30))
          .order("id")
          .range(f, t),
      ),
      paymentWorkflow(db),
      db.from("over_refunded_purchases").select("*").order("date").then(must),
      paymentsToMatch(db),
    ]);
  const links = await linkSuggestions(db, uncategorized.slice(0, 50));
  const outstanding = followups.filter((f) => f.received_cents < f.expected_cents);
  const groups = new Map<string, typeof recent>();
  for (const t of recent) {
    const key = JSON.stringify([
      t.account_id,
      t.date,
      t.amount_cents,
      (t.description || t.memo).trim().toLowerCase(),
    ]);
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  // A charge already paid back in full (e.g. a double charge the merchant refunded) is no longer a duplicate to review.
  const grouped = [...groups.values()]
    .filter((g) => g.length > 1)
    .flat()
    .map((t) => t.id);
  const back = new Map<string, number>();
  for (let i = 0; i < grouped.length; i += 100) {
    const refunds = must(
      await db
        .from("transactions")
        .select("refund_of, amount_cents")
        .in("refund_of", grouped.slice(i, i + 100))
        .gt("amount_cents", 0)
        .eq("pending", false)
        .eq("stale", false),
    );
    for (const r of refunds)
      if (r.refund_of && r.amount_cents > 0)
        back.set(r.refund_of, (back.get(r.refund_of) ?? 0) + r.amount_cents);
  }
  const duplicates = [...groups.values()]
    .map((g) => g.filter((t) => (back.get(t.id) ?? 0) < -t.amount_cents))
    .filter((g) => g.length > 1);
  return {
    as_of: now,
    sync,
    sync_needs_attention:
      !sync.last_success ||
      Date.now() - Date.parse(sync.last_success) > 2 * 864e5 ||
      sync.problems.length > 0 ||
      sync.coverage_gaps.length > 0 ||
      sync.unverified_coverage.length > 0 ||
      sync.match_reviews.length > 0 ||
      (!!sync.last_run && (!sync.last_run.ok || !!sync.last_run.error)),
    uncategorized_count: uncategorized.length,
    // suggested_link: the purchase this incoming money most likely pays back (merchant match); link it with edit_transactions refund_of + refund_kind
    uncategorized: uncategorized
      .slice(0, 50)
      .map((t) => (links[t.id] ? { ...t, suggested_link: links[t.id] } : t)),
    outstanding: outstanding.map((f) => ({ ...f, overdue: f.due_on < now })),
    card_payments: cardPayments,
    // a refund plus an airline credit can be real, so this only surfaces them
    over_refunded: overRefunded,
    // incoming Zelle/Venmo/PayPal/Cash App money not yet linked; suggested_person is a guess for record_repayment
    payments_to_match: toMatch,
    possible_duplicates: duplicates.slice(0, 20),
    note: "Duplicate groups are suggestions, never proof. Expectations are not received funds. Benefit eligibility comes from owner-entered terms. Lists of uncategorized transactions and duplicate groups are samples; use query for full details.",
  };
}

type Linked = { name: string; simplefin_id: string | null; balance_at: string | null };
// Linked accounts the bank feed is not keeping fresh: missing from the latest feed, or no bank refresh in 3 days.
export function syncProblems(accounts: Linked[], feedIds: string[] | null, nowMs: number) {
  return accounts.flatMap((a) =>
    feedIds && !feedIds.includes(a.simplefin_id!)
      ? [
          {
            name: a.name,
            balance_at: a.balance_at,
            why: "missing from the bank feed (disconnected?)",
          },
        ]
      : !a.balance_at || nowMs - Date.parse(a.balance_at) > 3 * 864e5
        ? [{ name: a.name, balance_at: a.balance_at, why: "bank hasn't refreshed it in 3+ days" }]
        : [],
  );
}

export async function syncHealth(db: Db) {
  const [runs, success, accounts, gaps, coverage, reviews, fullFeeds, drifts, oldPending] =
    await Promise.all([
      db
        .from("sync_runs")
        .select("created_at, ok, error, feed_accounts, inserted, merged")
        .order("created_at", { ascending: false })
        .limit(1)
        .then(must),
      lastSuccessfulSync(undefined, db),
      db
        .from("accounts")
        .select("id, name, simplefin_id, balance_at")
        .not("simplefin_id", "is", null)
        .eq("hidden", false)
        .order("name")
        .then(must),
      db
        .from("sync_coverage_gaps")
        .select("account_id, gap_from, gap_through, reason, backfill_before, needs_statement")
        .is("resolved_at", null)
        .order("gap_from")
        .then(must),
      db
        .from("sync_coverage")
        .select(
          "account_id, coverage_from, checked_at, recent_success_at, request_error, backfill_from, backfill_through, backfill_checked_at, backfill_error",
        )
        .then(must),
      all((f, t) =>
        db
          .from("sync_match_reviews")
          .select("id, account_id, date, amount_cents, description, pending, candidate_ids")
          .eq("status", "open")
          .order("created_at")
          .range(f, t),
      ),
      db
        .from("sync_runs")
        .select("feed_accounts,full_feed_ids")
        .not("full_feed_ids", "is", null)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .then(must),
      db
        .from("sync_runs")
        .select("balance_drift")
        .eq("recent_ok", true)
        .not("full_feed_ids", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .then(must),
      db
        .from("transactions")
        .select("id, account_id, date, amount_cents, memo")
        .eq("pending", true)
        .eq("stale", false)
        .lt("date", addDays(today(), -7))
        .order("date")
        .limit(50)
        .then(must),
    ]);
  const last = runs[0] ?? null;
  const entries = Array.isArray(last?.feed_accounts)
    ? (last.feed_accounts as { id: string; scope?: string; warnings?: string[] }[])
    : [];
  const full = fullFeeds[0];
  const feed = full?.full_feed_ids ?? null;
  const discovery = Array.isArray(full?.feed_accounts)
    ? (full.feed_accounts as { id: string; name: string; org: string }[])
    : [];
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  return {
    last_run: last && {
      at: last.created_at,
      ok: last.ok,
      error: last.error,
      inserted: last.inserted,
      merged: last.merged,
      scoped: entries.some((a) => a?.scope === "account"),
    },
    last_success: success,
    warnings: [...new Set(entries.flatMap((f) => f.warnings ?? []))],
    provider_accounts: discovery.filter((account) => feed?.includes(account.id)),
    linked_accounts: accounts.length,
    account_checks: accounts.map((a) => ({
      name: a.name,
      balance_at: a.balance_at,
      ...coverage.find((c) => c.account_id === a.id),
    })),
    problems: syncProblems(accounts, feed, Date.now()),
    coverage_gaps: gaps.map((g) => ({
      account_id: g.account_id,
      name: names.get(g.account_id) ?? "Linked account",
      from: g.gap_from,
      through: g.gap_through,
      reason: g.reason,
      backfill_before: g.backfill_before,
      needs_statement: g.needs_statement,
    })),
    unverified_coverage: accounts
      .filter((a) => !coverage.some((c) => c.account_id === a.id && c.coverage_from))
      .map((a) => ({ id: a.id, name: a.name })),
    match_reviews: reviews.map((r) => ({
      ...r,
      name: names.get(r.account_id) ?? "Linked account",
    })),
    balance_drift: (drifts[0]?.balance_drift ?? []) as BalanceDrift[],
    old_pending: oldPending,
  };
}

// Posted credits a follow-up can reconcile: unlinked ones, plus ones already linked to one of these purchases
// (the credit_autolink trigger links a same-card merchant credit on import without reconciling the follow-up).
// Credits that already back a receipt or a benefit use are left out; reconcile_followup refuses them.
export async function receiptCandidates(
  db: Db,
  purchase: { account_id?: string; date: string; purchase_ids: string[] },
) {
  const ids = purchase.purchase_ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  let query = db
    .from("transactions")
    .select("id, date, memo:display_name, amount_cents, refund_of");
  if (purchase.account_id) query = query.eq("account_id", purchase.account_id);
  query = ids.length
    ? query.or(`refund_of.is.null,refund_of.in.(${ids.join(",")})`)
    : query.is("refund_of", null);
  const credits = must(
    await query
      .gte("date", purchase.date)
      .gt("amount_cents", 0)
      .eq("pending", false)
      .eq("stale", false)
      .order("date", { ascending: false })
      .limit(30),
  );
  const linked = credits.map((c) => c.id);
  if (!linked.length) return credits;
  const [receipts, uses] = await Promise.all([
    db
      .from("followup_receipt_links")
      .select("transaction_id")
      .in("transaction_id", linked)
      .then(must),
    db.from("credit_uses").select("transaction_id").in("transaction_id", linked).then(must),
  ]);
  const used = new Set([...receipts, ...uses].map((r) => r.transaction_id));
  return credits.filter((c) => !used.has(c.id));
}

// One follow-up's choices from the shared per-account list: dated on or after its purchase, and unlinked or linked to that purchase.
export const followupCandidates = <C extends { date: string; refund_of: string | null }>(
  credits: C[],
  f: { purchase_id: string; purchase_date: string },
) =>
  credits.filter(
    (c) => c.date >= f.purchase_date && (c.refund_of == null || c.refund_of === f.purchase_id),
  );

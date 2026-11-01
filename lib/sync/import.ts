import type { Database } from "../database.types";
import { addDays } from "../money";
import { observeBank, planSync, type Existing, type FeedTxn, type SyncPlan } from "../match";
import { all, must } from "../supabase";
import type { SyncContext, SyncRun } from "./context";

const EXISTING_FIELDS =
  "id, account_id, source_id, date, amount_cents, memo, description, bank_observed, source, matched_at, pending, stale, created_at";

const sourceKey = (t: { account_id: string; source_id: string | null }) =>
  `${t.account_id}|${t.source_id}`;

// The share of the import that belongs to one account.
type AccountImport = Omit<SyncPlan, "warnings"> & {
  accountId: string;
  existing: Existing[];
  incoming: Map<string, FeedTxn>;
  checkedAt: string;
  counts: { inserted: number; merged: number };
  // Bank changes that were not applied, for the owner to read.
  kept: string[];
};

// Saves the retrieved transactions and returns notes about anything that needs the owner's attention.
export async function importTransactions(
  ctx: SyncContext,
  run: SyncRun,
  { from, checkedAt }: { from: string; checkedAt: string },
) {
  const incoming = newestCopies(run.transactions);
  const existing = await readExisting(ctx, run, incoming, from);
  await markLinkedPending(ctx, existing);
  const plan = await planImport(ctx, run, incoming, existing);
  const kept: string[] = [];
  for (const { id } of run.accounts) {
    if (run.results.writeFailures.has(id)) continue;
    const work: AccountImport = {
      accountId: id,
      ...planForAccount(plan, existing, id),
      incoming,
      checkedAt,
      counts: run.results.counts.get(id)!,
      kept,
    };
    try {
      await saveReviews(ctx, work);
      await insertNew(ctx, work);
      await applyMerges(ctx, work);
      await applyPosts(ctx, work);
      if (run.results.complete.has(id)) await applyCorrections(ctx, work);
      await markStale(ctx, work);
    } catch (e) {
      run.results.failWrite(id, e);
    }
  }
  const { failures, writeFailures } = run.results;
  if (run.accounts.every((a) => writeFailures.has(a.id)))
    throw new Error(run.accounts.map((a) => `${a.name || a.id}: ${failures.get(a.id)}`).join("; "));
  return [
    ...kept,
    ...plan.warnings,
    ...(plan.reviews.length
      ? [`${plan.reviews.length} possible statement overlap(s) need review on Accounts.`]
      : []),
  ];
}

// The recent and older requests overlap, so one ID can arrive twice. Keep one copy, preferring the posted one.
function newestCopies(transactions: FeedTxn[]) {
  const unique = new Map<string, FeedTxn>();
  for (const f of transactions) {
    const old = unique.get(sourceKey(f));
    if (!old || (old.pending && !f.pending)) unique.set(sourceKey(f), f);
  }
  return unique;
}

async function readExisting(
  ctx: SyncContext,
  run: SyncRun,
  incoming: Map<string, FeedTxn>,
  from: string,
) {
  const existing = await all<Existing>((f, t) =>
    ctx.db
      .from("transactions")
      .select(EXISTING_FIELDS)
      .in(
        "account_id",
        run.accounts.map((a) => a.id),
      )
      // Matching allows the dates to differ by five days.
      .gte("date", addDays(from, -5))
      .order("id")
      .range(f, t)
      .abortSignal(ctx.signal),
  );
  // The owner can move a bank transaction outside the date window without changing its bank ID.
  const found = new Set(existing.filter((row) => row.source_id !== null).map(sourceKey));
  const missing = new Map<string, Set<string>>();
  for (const [key, row] of incoming) {
    if (found.has(key)) continue;
    const ids = missing.get(row.account_id) ?? new Set<string>();
    missing.set(row.account_id, ids.add(row.source_id));
  }
  for (const [accountId, ids] of missing)
    existing.push(...(await findBySourceId(ctx, accountId, ids)));
  return existing;
}

// Long URLs are rejected, so IDs are looked up in batches limited by both count and encoded length.
async function findBySourceId(ctx: SyncContext, accountId: string, ids: Set<string>) {
  const maxIds = 100;
  const maxLength = 1400;
  const encodedLength = (id: string) => new URLSearchParams({ id }).toString().length + 10;
  // Very long IDs, or ones with filter punctuation, cannot go in a URL filter. Read the whole account instead.
  if ([...ids].some((id) => encodedLength(id) > maxLength || /[(),"\\]/.test(id))) {
    const rows = await all<Existing>((f, t) =>
      ctx.db
        .from("transactions")
        .select(EXISTING_FIELDS)
        .eq("account_id", accountId)
        .not("source_id", "is", null)
        .order("id")
        .range(f, t)
        .abortSignal(ctx.signal),
    );
    return rows.filter((row) => row.source_id !== null && ids.has(row.source_id));
  }
  const batches: string[][] = [];
  let length = 0;
  for (const id of ids) {
    const batch = batches.at(-1);
    if (!batch || batch.length >= maxIds || length + encodedLength(id) > maxLength) {
      batches.push([id]);
      length = encodedLength(id);
    } else {
      batch.push(id);
      length += encodedLength(id);
    }
  }
  const found: Existing[] = [];
  for (const batch of batches)
    found.push(
      ...(await all<Existing>((f, t) =>
        ctx.db
          .from("transactions")
          .select(EXISTING_FIELDS)
          .eq("account_id", accountId)
          .in("source_id", batch)
          .order("id")
          .range(f, t)
          .abortSignal(ctx.signal),
      )),
    );
  return found;
}

// A pending charge with an IOU, a refund or a split must not be retired without asking, so flag those rows.
async function markLinkedPending(ctx: SyncContext, existing: Existing[]) {
  const { db, signal } = ctx;
  const ids = [...new Set(existing.filter((r) => r.pending && !r.stale).map((r) => r.id))];
  const linked = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const [ious, refunds, splits] = await Promise.all([
      db.from("ious").select("transaction_id").in("transaction_id", batch).abortSignal(signal),
      db.from("transactions").select("refund_of").in("refund_of", batch).abortSignal(signal),
      db
        .from("transaction_allocations")
        .select("transaction_id")
        .in("transaction_id", batch)
        .abortSignal(signal),
    ]);
    for (const r of must(ious)) if (r.transaction_id) linked.add(r.transaction_id);
    for (const r of must(refunds)) if (r.refund_of) linked.add(r.refund_of);
    for (const r of must(splits)) if (r.transaction_id) linked.add(r.transaction_id);
  }
  for (const r of existing) if (linked.has(r.id)) r.linked = true;
}

async function planImport(
  ctx: SyncContext,
  run: SyncRun,
  incoming: Map<string, FeedTxn>,
  existing: Existing[],
) {
  const deleted = await all((f, t) =>
    ctx.db
      .from("deleted_sources")
      .select("*")
      .in(
        "account_id",
        run.accounts.map((a) => a.id),
      )
      .order("account_id")
      .order("source_hash")
      .range(f, t)
      .abortSignal(ctx.signal),
  );
  const awaitingReview = await all((f, t) =>
    ctx.db
      .from("sync_match_reviews")
      .select("account_id,source_id,candidate_ids")
      .eq("status", "open")
      .order("id")
      .range(f, t)
      .abortSignal(ctx.signal),
  );
  // A transaction already waiting for the owner's decision stays in review with the same candidates.
  const held = new Map(awaitingReview.map((r) => [sourceKey(r), r.candidate_ids]));
  const plan = planSync(
    [...incoming.values()].filter((f) => !held.has(sourceKey(f))),
    existing,
    deleted,
    run.results.complete,
    run.window.from,
  );
  for (const [key, feed] of incoming) {
    const candidate_ids = held.get(key);
    if (candidate_ids) plan.reviews.push({ feed, candidate_ids });
  }
  return plan;
}

function planForAccount(plan: SyncPlan, existing: Existing[], accountId: string) {
  const mine = existing.filter((t) => t.account_id === accountId);
  const ids = new Set(mine.map((t) => t.id));
  const forAccount = <T extends { feed: FeedTxn }>(items: T[]) =>
    items.filter((item) => item.feed.account_id === accountId);
  return {
    existing: mine,
    inserts: plan.inserts.filter((f) => f.account_id === accountId),
    reviews: forAccount(plan.reviews),
    merges: forAccount(plan.merges),
    posts: forAccount(plan.posts),
    stale: plan.stale.filter((id) => ids.has(id)),
  };
}

async function saveReviews(ctx: SyncContext, work: AccountImport) {
  const reviews = () => ctx.db.from("sync_match_reviews");
  for (const { feed, candidate_ids } of work.reviews) {
    const row = { ...feed, candidate_ids };
    await ctx.checkpoint();
    // Insert only: a review the owner resolved while this sync was running must stay resolved.
    must(
      await reviews()
        .upsert(row, { onConflict: "account_id,source_id", ignoreDuplicates: true })
        .abortSignal(ctx.signal),
    );
    // A dismissed pending charge that the bank sends again needs a new decision.
    must(
      await reviews()
        .update({ ...row, status: "open", resolved_at: null })
        .eq("account_id", feed.account_id)
        .eq("source_id", feed.source_id)
        .eq("status", "dismissed")
        .abortSignal(ctx.signal),
    );
    must(
      await reviews()
        .update(row)
        .eq("account_id", feed.account_id)
        .eq("source_id", feed.source_id)
        .eq("status", "open")
        .abortSignal(ctx.signal),
    );
  }
}

async function insertNew(ctx: SyncContext, work: AccountImport) {
  for (let i = 0; i < work.inserts.length; i += 500) {
    const rows = work.inserts.slice(i, i + 500).map((f) => ({
      account_id: f.account_id,
      date: f.date,
      amount_cents: f.amount_cents,
      memo: f.description || "(no description)",
      description: f.description,
      source: "simplefin",
      source_id: f.source_id,
      pending: f.pending,
      bank_observed: observeBank(f),
    }));
    await ctx.checkpoint();
    must(await ctx.db.from("transactions").insert(rows).abortSignal(ctx.signal));
    work.counts.inserted += rows.length;
  }
}

// Database guards refuse changes to entries the owner protected: a category split, a reconciled receipt, an expected
// refund, a linked card payment or repayment evidence. A refusal must not stop the rest of the sync.
const refused = (e: { code?: string } | null) => e?.code === "P0001";

const updateTransaction = (
  ctx: SyncContext,
  id: string,
  values: Database["public"]["Tables"]["transactions"]["Update"],
) => ctx.db.from("transactions").update(values).eq("id", id).abortSignal(ctx.signal);

// Attaches bank transactions to the entries they match. If the guard refuses, a pending one waits until it posts,
// and a posted one adds only its bank identity and keeps the owner's date.
async function applyMerges(ctx: SyncContext, work: AccountImport) {
  for (const { id, feed, manual_date } of work.merges) {
    const identity = {
      source: "simplefin",
      source_id: feed.source_id,
      description: feed.description,
      bank_observed: observeBank(feed),
      ...(manual_date ? { manual_date, matched_at: work.checkedAt } : {}),
    };
    await ctx.checkpoint();
    const res = await updateTransaction(ctx, id, {
      ...identity,
      date: feed.date,
      pending: feed.pending,
      stale: false,
    });
    if (!refused(res.error)) {
      must(res);
      work.counts.merged++;
      continue;
    }
    if (feed.pending) continue;
    must(await updateTransaction(ctx, id, identity));
    work.counts.merged++;
    work.kept.push(
      `Kept your date on "${feed.description || "a matched transaction"}": ${res.error!.message}`,
    );
  }
}

// Updates stored rows whose bank ID now arrives posted, or came back. If the guard refuses the bank's amount,
// the row still posts with the owner's.
async function applyPosts(ctx: SyncContext, work: AccountImport) {
  for (const { id, feed } of work.posts) {
    const observed = observeBank(feed);
    await ctx.checkpoint();
    const res = await updateTransaction(ctx, id, {
      pending: feed.pending,
      stale: false,
      ...observed,
      bank_observed: observed,
    });
    if (!refused(res.error)) {
      must(res);
      work.counts.merged++;
      continue;
    }
    if (!feed.pending) {
      const posted = await updateTransaction(ctx, id, {
        pending: false,
        stale: false,
        date: feed.date,
        bank_observed: observed,
      });
      if (!refused(posted.error)) {
        must(posted);
        work.counts.merged++;
      }
    }
    work.kept.push(
      `Kept your amount on "${feed.description || "a pending transaction"}"; the bank posted ${feed.amount_cents} cents: ${res.error!.message}`,
    );
  }
}

// Follows changes the bank makes to a posted transaction, unless the owner has edited the same field.
async function applyCorrections(ctx: SyncContext, work: AccountImport) {
  const firstObservations = [];
  for (const row of work.existing) {
    if (row.source !== "simplefin" || !row.source_id || row.pending || row.stale) continue;
    const feed = work.incoming.get(sourceKey(row));
    if (!feed || feed.pending) continue;
    const next = observeBank(feed);
    const previous = row.bank_observed;
    const needsReview = () =>
      work.kept.push(
        `Review bank correction for "${row.memo || row.description || "a transaction"}" (${row.date}, ${row.amount_cents} cents). Bank reports ${next.date}, ${next.amount_cents} cents. Your entry was kept.`,
      );
    if (!previous) {
      if (row.date === next.date && row.amount_cents === next.amount_cents)
        firstObservations.push({ ...next, id: row.id, source_id: row.source_id });
      else needsReview();
      continue;
    }
    const changed = (["date", "amount_cents", "description"] as const).filter(
      (k) => next[k] !== previous[k],
    );
    if (!changed.length) continue;
    const signChanged = Math.sign(next.amount_cents) !== Math.sign(previous.amount_cents);
    const edited = changed.some(
      (k) => (row[k] ?? "") !== previous[k] && (row[k] ?? "") !== next[k],
    );
    if (signChanged || edited) {
      needsReview();
      continue;
    }
    await ctx.checkpoint();
    const res = await correctRow(ctx, row, {
      ...Object.fromEntries(changed.map((k) => [k, next[k]])),
      bank_observed: next,
    });
    if (refused(res.error) || (!res.error && !res.data?.length)) needsReview();
    else {
      must(res);
      work.counts.merged++;
    }
  }
  for (let i = 0; i < firstObservations.length; i += 500) {
    await ctx.checkpoint();
    must(
      await ctx.db
        .rpc("observe_simplefin_transactions", { p_rows: firstObservations.slice(i, i + 500) })
        .abortSignal(ctx.signal),
    );
  }
}

// Matches on every value that was read, so an edit the owner makes during the sync is not overwritten.
function correctRow(
  ctx: SyncContext,
  row: Existing,
  values: Database["public"]["Tables"]["transactions"]["Update"],
) {
  const update = ctx.db
    .from("transactions")
    .update(values)
    .eq("id", row.id)
    .eq("account_id", row.account_id)
    .eq("source_id", row.source_id!)
    .eq("pending", false)
    .eq("stale", false)
    .eq("date", row.date)
    .eq("amount_cents", row.amount_cents);
  const unchanged =
    row.description == null
      ? update.is("description", null)
      : update.eq("description", row.description);
  return unchanged.select("id").abortSignal(ctx.signal);
}

async function markStale(ctx: SyncContext, work: AccountImport) {
  if (!work.stale.length) return;
  await ctx.checkpoint();
  must(
    await ctx.db
      .from("transactions")
      .update({ stale: true })
      .in("id", work.stale)
      .abortSignal(ctx.signal),
  );
}

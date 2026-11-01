import { randomUUID } from "node:crypto";
import { addDays, dayStart } from "../money";
import type { FeedTxn } from "../match";
import type { LinkedAccount, SyncContext, SyncRun } from "./context";
import {
  maxDate,
  minDate,
  oldestTransaction,
  queueCoverageWrite,
  type Coverage,
  type Gap,
} from "./coverage";
import {
  appendTransactions,
  issueForAccount,
  requestFeed,
  reserveRequest,
  scopeIssues,
  simplefinIssues,
} from "./fetch";

type Attempt = { gap: Gap; from: string; through: string; at: string };

// Retrieves one bounded range of older history per run. Returns its first day, or null if nothing was retrieved.
export async function backfillOneRange(ctx: SyncContext, run: SyncRun): Promise<string | null> {
  const gap = nextGap(run);
  if (!gap || !(await reserveRequest(ctx, true))) return null;
  const acct = run.accounts.find((a) => a.id === gap.account_id)!;
  try {
    // Five days of overlap after the cursor and 38 before it stay within the provider's 45-day range.
    const from = maxDate(gap.gap_from, addDays(gap.backfill_before, -38));
    const through = minDate(run.window.through, addDays(gap.backfill_before, 5));
    const { transactions, failure } = await fetchRange(ctx, run, acct, { from, through });
    const attempt = { gap, from, through, at: new Date().toISOString() };
    await ctx.checkpoint();
    if (failure !== null) {
      recordFailedAttempt(ctx, run, attempt, failure);
      return null;
    }
    run.transactions.push(...transactions);
    if (transactions.some((t) => !t.pending && t.date <= gap.backfill_before))
      recordProgress(ctx, run, attempt);
    else recordEmptyRange(ctx, run, attempt);
    return from;
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    recordFailedRequest(ctx, run, gap, (e as Error).message);
    return null;
  }
}

// Taking the least recently attempted gap keeps one failing account from holding up the others.
function nextGap(run: SyncRun): Gap | undefined {
  return run.gaps
    .filter((g) => !g.resolved_at && !g.needs_statement && run.results.complete.has(g.account_id))
    .sort(
      (a, b) =>
        (a.last_attempt_at ?? "").localeCompare(b.last_attempt_at ?? "") ||
        a.created_at.localeCompare(b.created_at),
    )[0];
}

async function fetchRange(
  ctx: SyncContext,
  run: SyncRun,
  acct: LinkedAccount,
  range: { from: string; through: string },
) {
  const feed = await requestFeed(ctx, run.accessUrl, {
    from: range.from,
    end: Math.min(run.window.end, dayStart(addDays(range.through, 1))),
    pending: acct.include_pending,
    simplefinId: acct.simplefin_id,
  });
  const issues = scopeIssues(simplefinIssues(feed), feed.accounts);
  run.issues.push(...issues.filter((i) => i.advisory));
  const provider = feed.accounts.find((a) => a.id === acct.simplefin_id);
  const transactions: FeedTxn[] = [];
  if (Array.isArray(provider?.transactions))
    appendTransactions(transactions, provider, acct, range);
  const failure =
    issueForAccount(issues, acct, provider, true)?.message ??
    (!provider
      ? "SimpleFIN did not return the requested account during backfill"
      : !Array.isArray(provider.transactions)
        ? "SimpleFIN did not return a transaction list during backfill"
        : null);
  return { transactions, failure };
}

function recordProgress(ctx: SyncContext, run: SyncRun, { gap, from, through, at }: Attempt) {
  const finished = from === gap.gap_from;
  const update = {
    backfill_before: finished ? gap.backfill_before : addDays(from, -1),
    last_attempt_at: at,
    ...(finished ? { resolved_at: at } : {}),
  };
  queueGapUpdate(ctx, run, gap, update);
  const prior = run.coverage.get(gap.account_id)!;
  const row: Coverage = {
    ...prior,
    coverage_from: minDate(prior.coverage_from, from),
    coverage_through: maxDate(prior.coverage_through, through),
    oldest_returned: oldestTransaction(run, gap.account_id, prior),
  };
  queueAttempt(ctx, run, row, { from, through, at, error: null });
}

// No posted transactions can mean a quiet month or missing history, so ask the owner to check the statement.
function recordEmptyRange(ctx: SyncContext, run: SyncRun, { gap, from, through, at }: Attempt) {
  const statementId = randomUUID();
  queueCoverageWrite(run, gap.account_id, () =>
    ctx.db
      .rpc("mark_empty_sync_window", {
        p_gap: gap.id,
        p_statement: statementId,
        p_from: from,
        p_through: gap.backfill_before,
        p_attempted: at,
      })
      .abortSignal(ctx.signal),
  );
  queueAttempt(ctx, run, run.coverage.get(gap.account_id)!, {
    from,
    through,
    at,
    error:
      "The bank returned no posted transactions for this older range. Compare with your statement.",
  });
}

function recordFailedAttempt(
  ctx: SyncContext,
  run: SyncRun,
  { gap, from, through, at }: Attempt,
  error: string,
) {
  queueGapUpdate(ctx, run, gap, { last_attempt_at: at });
  queueAttempt(ctx, run, run.coverage.get(gap.account_id)!, { from, through, at, error });
  run.results.failures.set(gap.account_id, error);
}

function recordFailedRequest(ctx: SyncContext, run: SyncRun, gap: Gap, error: string) {
  const at = new Date().toISOString();
  run.results.failures.set(gap.account_id, error);
  // The attempt is recorded so other gaps get their turn; the cursor stays where it was.
  queueGapUpdate(ctx, run, gap, { last_attempt_at: at });
  queueCoverageWrite(run, gap.account_id, () =>
    ctx.db
      .from("sync_coverage")
      .update({ backfill_checked_at: at, backfill_error: error })
      .eq("account_id", gap.account_id)
      .abortSignal(ctx.signal),
  );
}

function queueGapUpdate(
  ctx: SyncContext,
  run: SyncRun,
  gap: Gap,
  update: { last_attempt_at: string; backfill_before?: string; resolved_at?: string },
) {
  queueCoverageWrite(run, gap.account_id, () =>
    ctx.db.from("sync_coverage_gaps").update(update).eq("id", gap.id).abortSignal(ctx.signal),
  );
}

function queueAttempt(
  ctx: SyncContext,
  run: SyncRun,
  coverage: Coverage,
  attempt: { from: string; through: string; at: string; error: string | null },
) {
  const row = {
    ...coverage,
    backfill_from: attempt.from,
    backfill_through: attempt.through,
    backfill_checked_at: attempt.at,
    backfill_error: attempt.error,
  };
  queueCoverageWrite(run, coverage.account_id, () =>
    ctx.db.from("sync_coverage").upsert(row, { onConflict: "account_id" }).abortSignal(ctx.signal),
  );
}

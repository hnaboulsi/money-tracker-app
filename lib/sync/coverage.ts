import { randomUUID } from "node:crypto";
import { addDays, dateIn } from "../money";
import { all, must } from "../supabase";
import type { LinkedAccount, SyncContext, SyncRun } from "./context";
import { issueForAccount, isUnscoped } from "./fetch";

// Which dates have been retrieved for one account. The recent_* dates are the unbroken range up to the last good sync.
export type Coverage = {
  recent_from?: string | null;
  recent_through?: string | null;
  recent_success_at?: string | null;
  recent_sweep_at?: string | null;
  account_id: string;
  requested_from: string;
  requested_through: string;
  coverage_from: string | null;
  coverage_through: string | null;
  oldest_returned: string | null;
  checked_at: string;
  request_error: string | null;
};
// Dates still to be retrieved. Backfill works from the newest day to the oldest; backfill_before is the next one.
export type Gap = {
  id: string;
  account_id: string;
  gap_from: string;
  gap_through: string;
  reason: string;
  backfill_before: string;
  created_at: string;
  last_attempt_at: string | null;
  resolved_at: string | null;
  needs_statement: boolean;
};
type DateRange = { from: string; through: string };
export type RequestWindow = DateRange & {
  // The oldest date a recent request may ask for.
  earliest: string;
  // The end of the request, in epoch seconds.
  end: number;
  pending: boolean;
};
export type CoverageWrite = {
  accountId: string;
  write: () => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

export const minDate = (a: string | null | undefined, b: string) => (!a || b < a ? b : a);
export const maxDate = (a: string | null | undefined, b: string) => (!a || b > a ? b : a);

export async function readCoverage(ctx: SyncContext, accounts: LinkedAccount[]) {
  const rows = await all<Coverage>((f, t) =>
    ctx.db
      .from("sync_coverage")
      .select("*")
      .in(
        "account_id",
        accounts.map((a) => a.id),
      )
      .order("account_id")
      .range(f, t)
      .abortSignal(ctx.signal),
  );
  return new Map(rows.map((r) => [r.account_id, r]));
}

export function readOpenGaps(ctx: SyncContext, accounts: LinkedAccount[]) {
  return all<Gap>((f, t) =>
    ctx.db
      .from("sync_coverage_gaps")
      .select("*")
      .in(
        "account_id",
        accounts.map((a) => a.id),
      )
      .is("resolved_at", null)
      .order("last_attempt_at", { ascending: true, nullsFirst: true })
      .order("created_at")
      .range(f, t)
      .abortSignal(ctx.signal),
  );
}

// One request covers every linked account, so it starts at the earliest date any of them needs.
export async function requestWindow(
  ctx: SyncContext,
  accounts: LinkedAccount[],
  coverage: Map<string, Coverage>,
): Promise<RequestWindow> {
  const clock = new Date();
  const through = dateIn(clock);
  // 43 days stays under the provider's 45-day range even when daylight saving ends inside it.
  const earliest = addDays(through, -43);
  const pendingAccounts = accounts.filter((a) => a.include_pending).map((a) => a.id);
  const oldestPending = pendingAccounts.length
    ? await oldestOpenPending(ctx, pendingAccounts, earliest)
    : undefined;
  const starts = accounts.map((a) => {
    const prior = coverage.get(a.id);
    const cursor = prior?.recent_through;
    // A weekly sweep of the whole window catches older corrections; other requests are incremental.
    const sweepDue =
      !prior?.recent_sweep_at ||
      Date.parse(prior.recent_sweep_at) <= clock.getTime() - 7 * 86400_000;
    const start = cursor && !sweepDue ? addDays(cursor, -5) : earliest;
    return maxDate(earliest, maxDate(a.sync_start, minDate(through, start)));
  });
  return {
    from: starts.reduce((from, start) => minDate(from, start), minDate(oldestPending, through)),
    through,
    earliest,
    end: Math.floor(clock.getTime() / 1000),
    pending: pendingAccounts.length > 0,
  };
}

async function oldestOpenPending(ctx: SyncContext, accountIds: string[], earliest: string) {
  const [oldest] = must(
    await ctx.db
      .from("transactions")
      .select("date")
      .eq("source", "simplefin")
      .eq("pending", true)
      .eq("stale", false)
      .in("account_id", accountIds)
      .gte("date", earliest)
      .order("date")
      .limit(1)
      .abortSignal(ctx.signal),
  );
  return oldest?.date;
}

// Coverage is written last: a date may only count as retrieved once its transactions and reviews are saved.
export function queueCoverageWrite(run: SyncRun, accountId: string, write: CoverageWrite["write"]) {
  run.coverageWrites.push({ accountId, write });
}

export async function saveCoverage(ctx: SyncContext, run: SyncRun) {
  for (const { accountId, write } of run.coverageWrites) {
    if (run.results.writeFailures.has(accountId)) continue;
    try {
      await ctx.checkpoint();
      must(await write());
    } catch (e) {
      run.results.failWrite(accountId, e);
    }
  }
}

// Works out which dates the recent request settled for each account, and which are still missing.
export function recordCoverage(ctx: SyncContext, run: SyncRun, checkedAt: string) {
  for (const acct of run.accounts) {
    const { problem, doubt, complete } = responseQuality(run, acct);
    if (problem) run.results.failures.set(acct.id, problem);
    if (complete) run.results.complete.add(acct.id);

    const prior = run.coverage.get(acct.id);
    const recent = recentRange(run, acct, prior);
    const row = coverageRow(run, acct, { prior, recent, problem, complete, checkedAt });
    queueCoverageWrite(run, acct.id, () =>
      ctx.db
        .from("sync_coverage")
        .upsert(row, { onConflict: "account_id" })
        .abortSignal(ctx.signal),
    );
    run.coverage.set(acct.id, row);

    const addGap = (from: string, through: string, reason: string) =>
      queueGap(ctx, run, acct.id, { from, through }, reason, checkedAt);
    const reason = problem || doubt;
    if (reason) {
      // Dates before the last good sync are already covered, so only the days after it are missing.
      const uncovered = prior?.recent_through
        ? maxDate(run.window.from, addDays(prior.recent_through, 1))
        : run.window.from;
      addGap(maxDate(acct.sync_start, uncovered), run.window.through, reason);
    }
    trimGaps(ctx, run, acct, { complete, recentFrom: recent.from, checkedAt });
    if (!complete) continue;
    if (acct.sync_start && acct.sync_start < recent.requestedFrom)
      addGap(
        acct.sync_start,
        addDays(prior?.coverage_from ?? recent.requestedFrom, -1),
        "History before the recent SimpleFIN request has not been retrieved yet",
      );
    if (prior?.recent_through && prior.recent_through < recent.requestedFrom)
      addGap(
        maxDate(acct.sync_start, addDays(prior.recent_through, 1)),
        addDays(recent.requestedFrom, -1),
        "A previous sync did not retrieve this date range",
      );
  }
}

// problem: this account was not retrieved. doubt: an error somewhere in the feed might be about this account.
function responseQuality(run: SyncRun, acct: LinkedAccount) {
  const provider = run.feed.accounts.findLast((a) => a.id === acct.simplefin_id);
  const hasTransactions = Array.isArray(provider?.transactions);
  const problem =
    issueForAccount(run.issues, acct, provider)?.message ??
    (!provider
      ? "SimpleFIN did not return this linked account"
      : !hasTransactions && acct.kind !== "investment"
        ? "SimpleFIN did not return a transaction list"
        : null);
  const doubt = run.issues.find((i) => isUnscoped(i, provider))?.message ?? null;
  const complete =
    hasTransactions &&
    !problem &&
    !doubt &&
    !run.results.writeFailures.has(acct.id) &&
    (!acct.sync_start || acct.sync_start <= run.window.through);
  return { problem, doubt, complete };
}

// requestedFrom: the first day this request covers for the account.
// from: the first day of the unbroken range, which extends the previous one when the two touch.
function recentRange(run: SyncRun, acct: LinkedAccount, prior: Coverage | undefined) {
  const requestedFrom = maxDate(acct.sync_start, run.window.from);
  const continuous = prior?.recent_through && addDays(prior.recent_through, 1) >= requestedFrom;
  const from = continuous
    ? maxDate(acct.sync_start, minDate(prior.recent_from, requestedFrom))
    : requestedFrom;
  return { requestedFrom, from };
}

function coverageRow(
  run: SyncRun,
  acct: LinkedAccount,
  found: {
    prior: Coverage | undefined;
    recent: { requestedFrom: string; from: string };
    problem: string | null;
    complete: boolean;
    checkedAt: string;
  },
): Coverage {
  const { prior, recent, checkedAt } = found;
  const { window } = run;
  const request = {
    account_id: acct.id,
    requested_from: window.from,
    requested_through: window.through,
    checked_at: checkedAt,
    request_error: found.problem,
  };
  // An incomplete response keeps the last good dates.
  if (!found.complete)
    return {
      ...request,
      coverage_from: prior?.coverage_from ?? null,
      coverage_through: prior?.coverage_through ?? null,
      oldest_returned: prior?.oldest_returned ?? null,
    };
  const swept = window.from <= maxDate(acct.sync_start, window.earliest);
  return {
    ...request,
    coverage_from: minDate(prior?.coverage_from, recent.requestedFrom),
    coverage_through: maxDate(prior?.coverage_through, window.through),
    oldest_returned: oldestTransaction(run, acct.id, prior),
    recent_from: recent.from,
    recent_through: window.through,
    recent_success_at: checkedAt,
    recent_sweep_at: swept ? checkedAt : (prior?.recent_sweep_at ?? null),
  };
}

export const oldestTransaction = (run: SyncRun, accountId: string, prior: Coverage | undefined) =>
  run.transactions
    .filter((t) => t.account_id === accountId)
    .reduce<string | null>((oldest, t) => minDate(oldest, t.date), prior?.oldest_returned ?? null);

const accountGaps = (run: SyncRun, accountId: string) =>
  run.gaps.filter((g) => !g.resolved_at && g.account_id === accountId);

function queueGap(
  ctx: SyncContext,
  run: SyncRun,
  accountId: string,
  range: DateRange,
  reason: string,
  createdAt: string,
) {
  if (range.from > range.through) return;
  for (const part of withoutGaps(range, accountGaps(run, accountId))) {
    const row = {
      id: randomUUID(),
      account_id: accountId,
      gap_from: part.from,
      gap_through: part.through,
      reason,
      backfill_before: part.through,
      created_at: createdAt,
    };
    queueCoverageWrite(run, accountId, () =>
      ctx.db.from("sync_coverage_gaps").insert(row).abortSignal(ctx.signal),
    );
    run.gaps.push({ ...row, last_attempt_at: null, resolved_at: null, needs_statement: false });
  }
}

// The parts of a range that no existing gap already covers.
function withoutGaps(range: DateRange, gaps: Gap[]) {
  let parts = [range];
  for (const gap of gaps)
    parts = parts.flatMap((part) => {
      if (gap.gap_through < part.from || gap.gap_from > part.through) return [part];
      return [
        { from: part.from, through: addDays(gap.gap_from, -1) },
        { from: addDays(gap.gap_through, 1), through: part.through },
      ].filter((p) => p.from <= p.through);
    });
  return parts;
}

// Drops the days of each gap that fall before the owner's start date or that this request just covered.
function trimGaps(
  ctx: SyncContext,
  run: SyncRun,
  acct: LinkedAccount,
  found: { complete: boolean; recentFrom: string; checkedAt: string },
) {
  for (const gap of accountGaps(run, acct.id)) {
    const from = maxDate(acct.sync_start, gap.gap_from);
    const through =
      found.complete && !gap.needs_statement && gap.backfill_before <= run.window.through
        ? minDate(gap.backfill_before, addDays(found.recentFrom, -1))
        : gap.backfill_before;
    const update =
      from > through
        ? { resolved_at: found.checkedAt }
        : from !== gap.gap_from || through !== gap.backfill_before
          ? { gap_from: from, gap_through: through, backfill_before: through }
          : null;
    if (!update) continue;
    Object.assign(gap, update);
    queueCoverageWrite(run, acct.id, () =>
      ctx.db.from("sync_coverage_gaps").update(update).eq("id", gap.id).abortSignal(ctx.signal),
    );
  }
}

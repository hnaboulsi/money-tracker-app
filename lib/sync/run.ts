import { randomUUID } from "node:crypto";
import { all, must, type Db } from "../supabase";
import { backfillOneRange } from "./backfill";
import { checkBalances, saveBalance, syncHoldings, type BalanceDrift } from "./balances";
import { trackResults, type LinkedAccount, type SyncContext, type SyncRun } from "./context";
import {
  minDate,
  readCoverage,
  readOpenGaps,
  recordCoverage,
  requestWindow,
  saveCoverage,
  type RequestWindow,
} from "./coverage";
import {
  appendTransactions,
  issueForAccount,
  requestFeed,
  reserveRequest,
  scopeIssues,
  simplefinIssues,
} from "./fetch";
import { importTransactions } from "./import";

const TIMED_OUT = "Bank sync exceeded its time limit. Already imported rows were kept.";

export type SyncTrigger = "manual" | "automatic" | "mcp";

export class SyncDeferred extends Error {
  constructor(
    readonly outcome: "busy" | "cooldown",
    readonly retryAt: string,
  ) {
    super(
      outcome === "busy" ? "A sync is already running." : "Please wait a minute between syncs.",
    );
  }
}

// Runs one sync under a lease, so two callers never import at the same time.
export async function runSync(db: Db, opts: { trigger: SyncTrigger; accountId?: string }) {
  const token = randomUUID();
  const signal = AbortSignal.timeout(4 * 60e3);
  const [attempt] = must(
    await db
      .rpc("begin_sync_attempt", {
        p_token: token,
        p_trigger: opts.trigger,
        p_account: opts.accountId ?? null,
      })
      .abortSignal(signal),
  );
  if (attempt.outcome === "busy" || attempt.outcome === "cooldown")
    throw new SyncDeferred(attempt.outcome, attempt.retry_at);
  const checkpoint = async () => {
    signal.throwIfAborted();
    must(await db.rpc("assert_sync_lease", { p_token: token }).abortSignal(signal));
  };
  let outcome = "failed";
  try {
    const result = await syncData({ db, signal, checkpoint, token }, opts.accountId);
    outcome =
      result.ok && result.recent_ok
        ? "completed"
        : result.ok || result.accounts.some((a) => a.recent_ok)
          ? "partial"
          : "failed";
    return result;
  } catch (e) {
    if (signal.aborted) {
      outcome = "timed_out";
      throw new Error(TIMED_OUT);
    }
    throw e;
  } finally {
    const finished = await db
      .rpc("finish_sync_attempt", { p_token: token, p_outcome: outcome })
      .abortSignal(AbortSignal.timeout(8000));
    if (finished.error) console.warn("Sync attempt finalization failed");
  }
}

async function syncData(ctx: SyncContext, accountId?: string) {
  const accessUrl = process.env.SIMPLEFIN_ACCESS_URL;
  if (!accessUrl) throw new Error("SIMPLEFIN_ACCESS_URL is not set");
  try {
    const accounts = await linkedAccounts(ctx, accountId);
    const coverage = await readCoverage(ctx, accounts);
    const window = await requestWindow(ctx, accounts, coverage);
    const feed = await fetchRecent(ctx, accessUrl, window, accountId ? accounts[0] : undefined);
    const run: SyncRun = {
      accessUrl,
      accounts,
      window,
      feed,
      issues: scopeIssues(simplefinIssues(feed), feed.accounts),
      results: trackResults(accounts, ctx.signal),
      transactions: [],
      coverage,
      gaps: await readOpenGaps(ctx, accounts),
      coverageWrites: [],
    };
    const { holdings, withBalance } = await saveReadings(ctx, run);

    const checkedAt = new Date().toISOString();
    recordCoverage(ctx, run, checkedAt);
    const backfilledFrom = await backfillOneRange(ctx, run);
    const importNotes = await importTransactions(ctx, run, {
      from: minDate(backfilledFrom, window.from),
      checkedAt,
    });
    await saveCoverage(ctx, run);

    const drift = await checkBalances(
      ctx,
      accounts.filter(
        (a) =>
          withBalance.has(a.id) &&
          run.results.recentOk(a.id) &&
          ["checking", "savings", "credit"].includes(a.kind ?? ""),
      ),
    );
    const historyPending = await countOpenGaps(ctx, accounts);
    const summary = summarize(run, accountId, importNotes, drift);
    await ctx.checkpoint();
    must(await ctx.db.from("sync_runs").insert(summary.record).abortSignal(ctx.signal));
    return {
      ...summary.record,
      accounts: summary.accounts,
      warnings: summary.warnings,
      holdings,
      history_pending: historyPending,
    };
  } catch (e) {
    await recordFailedRun(ctx, e as Error, accountId);
    throw e;
  }
}

async function linkedAccounts(ctx: SyncContext, accountId?: string): Promise<LinkedAccount[]> {
  let query = ctx.db
    .from("accounts")
    .select("id, name, simplefin_id, sync_start, include_pending, flip_balance, kind, balance_at")
    .not("simplefin_id", "is", null);
  if (accountId) query = query.eq("id", accountId);
  const accounts = must(await query.abortSignal(ctx.signal));
  if (!accounts.length)
    throw new Error(
      accountId ? "This account is not linked for sync" : "No accounts are linked for sync",
    );
  return accounts;
}

async function fetchRecent(
  ctx: SyncContext,
  accessUrl: string,
  window: RequestWindow,
  onlyAccount?: LinkedAccount,
) {
  if (!(await reserveRequest(ctx, false)))
    throw new Error("The SimpleFIN daily request limit has been reached. Try again later.");
  return requestFeed(ctx, accessUrl, { ...window, simplefinId: onlyAccount?.simplefin_id });
}

// Collects each account's transactions and saves its holdings and balance.
async function saveReadings(ctx: SyncContext, run: SyncRun) {
  const bySimplefinId = new Map(run.accounts.map((a) => [a.simplefin_id, a]));
  const withBalance = new Set<string>();
  let holdings = 0;
  for (const provider of run.feed.accounts) {
    const acct = bySimplefinId.get(provider.id);
    if (!acct || issueForAccount(run.issues, acct, provider)) continue;
    try {
      if (Array.isArray(provider.transactions))
        appendTransactions(run.transactions, provider, acct, run.window);
      if (provider.holdings) holdings += await syncHoldings(ctx, acct.id, provider.holdings);
      if (await saveBalance(ctx, acct, provider)) withBalance.add(acct.id);
    } catch (e) {
      run.results.failWrite(acct.id, e);
    }
  }
  return { holdings, withBalance };
}

async function countOpenGaps(ctx: SyncContext, accounts: LinkedAccount[]) {
  const gaps = await all((f, t) =>
    ctx.db
      .from("sync_coverage_gaps")
      .select("id")
      .in(
        "account_id",
        accounts.map((a) => a.id),
      )
      .is("resolved_at", null)
      .eq("needs_statement", false)
      .order("id")
      .range(f, t)
      .abortSignal(ctx.signal),
  );
  return gaps.length;
}

// Builds the sync_runs row. Older history still in the queue is progress, so it is not reported as an error.
function summarize(
  run: SyncRun,
  accountId: string | undefined,
  importNotes: string[],
  drift: BalanceDrift[],
) {
  const accounts = accountResults(run);
  const failures = accounts.filter((a) => !a.ok);
  const notes = [
    ...run.issues
      .filter((i) => !i.advisory && !failures.some((a) => a.error === i.message))
      .map((i) => i.message),
    ...importNotes,
    ...failures.map((a) => `${a.name}: ${a.error}`),
  ];
  const warnings = [...new Set(run.issues.filter((i) => i.advisory).map((i) => i.message))];
  const record = {
    ok: !notes.length,
    recent_ok: accounts.every((a) => a.recent_ok),
    inserted: accounts.reduce((sum, a) => sum + a.inserted, 0),
    merged: accounts.reduce((sum, a) => sum + a.merged, 0),
    error: notes.length ? [...new Set(notes)].join("; ") : null,
    full_feed_ids: accountId ? null : [...new Set(run.feed.accounts.map((a) => a.id))],
    balance_drift: drift.length ? drift : null,
    feed_accounts: feedAccounts(run, accounts, warnings, accountId ? "account" : "all"),
  };
  return { record, accounts, warnings };
}

const accountResults = ({ accounts, results }: SyncRun) =>
  accounts.map((a) => ({
    account_id: a.id,
    name: a.name || a.id,
    recent_ok: results.recentOk(a.id),
    ok: !results.failures.has(a.id),
    error: results.failures.get(a.id) ?? null,
    ...results.counts.get(a.id)!,
  }));

// Linked accounts with their results. A full sync also lists the bank accounts that are not linked yet.
function feedAccounts(
  run: SyncRun,
  results: ReturnType<typeof accountResults>,
  warnings: string[],
  scope: "account" | "all",
) {
  const provider = new Map(run.feed.accounts.map((a) => [a.id, a]));
  const linked = new Set(run.accounts.map((a) => a.simplefin_id));
  return [
    ...run.accounts.map((a, i) => ({
      id: a.simplefin_id!,
      scope,
      warnings,
      org: provider.get(a.simplefin_id!)?.org?.name ?? "",
      ...results[i],
    })),
    ...(scope === "all" ? run.feed.accounts : [])
      .filter((a) => !linked.has(a.id))
      .map((a) => ({ id: a.id, name: a.name, org: a.org?.name ?? "", scope, warnings })),
  ];
}

async function recordFailedRun(ctx: SyncContext, e: Error, accountId?: string) {
  const saved = await ctx.db
    .from("sync_runs")
    .insert({
      ok: false,
      recent_ok: false,
      error: ctx.signal.aborted ? TIMED_OUT : e.message,
      ...(accountId
        ? { feed_accounts: [{ account_id: accountId, scope: "account", ok: false }] }
        : {}),
    })
    // The run's own signal may already have timed out.
    .abortSignal(AbortSignal.timeout(8000));
  if (saved.error) console.warn("Sync failure could not be recorded");
}

import { db, must, all } from "@/lib/supabase";
import { addDays, fmt, fmtDate, stamp, today } from "@/lib/money";
import { Form } from "@/components/form";
import { dismissPendingSyncMatch, resolveSyncMatch, saveAccount } from "@/app/actions";
import { AccountsManager } from "@/components/accounts-manager";
import { SyncActivity } from "@/components/sync-activity";
import { syncActivity } from "@/lib/sync-status";
import { syncHealth } from "@/lib/review";

export default async function Accounts() {
  const supabase = await db();
  const [accounts, balances, recent, health, activity] = await Promise.all([
    supabase
      .from("accounts")
      .select(
        "id, name, kind, last4, sync_start, include_pending, hidden, simplefin_id, externally_paid",
      )
      .order("name")
      .then(must),
    supabase
      .from("account_balances")
      .select("id, balance_cents, balance_source, balance_complete, balance_estimated")
      .then(must),
    all((f, t) =>
      supabase
        .from("transactions")
        .select("account_id")
        .gte("date", addDays(today(), -90))
        .order("id")
        .range(f, t),
    ),
    syncHealth(supabase),
    syncActivity(supabase),
  ]);
  const lastRun = health.last_run;
  const balance = new Map(balances.map((b) => [b.id, b]));
  const uses = new Map<string, number>();
  for (const r of recent) uses.set(r.account_id, (uses.get(r.account_id) ?? 0) + 1);
  const frequent = [...uses]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id]) => id);
  const linked = new Set(accounts.map((a) => a.simplefin_id));
  const feed = health.provider_accounts.filter((f) => !linked.has(f.id));
  const importing = health.coverage_gaps.filter((g) => !g.needs_statement);
  const statementChecks = health.coverage_gaps.filter((g) => g.needs_statement);
  const candidateIds = [...new Set(health.match_reviews.flatMap((r) => r.candidate_ids))];
  const candidates = candidateIds.length
    ? await all((f, t) =>
        supabase
          .from("transactions")
          .select("id,date,memo,description,amount_cents")
          .in("id", candidateIds)
          .order("id")
          .range(f, t),
      )
    : [];

  return (
    <div className="ui-page">
      <section aria-label="Sync health" className="flex flex-col gap-1 text-sm">
        <SyncActivity
          initial={activity}
          accounts={Object.fromEntries(accounts.map((a) => [a.id, a.name]))}
          lastSuccess={health.last_success}
          timeZone={process.env.TZ_NAME || "America/Los_Angeles"}
        />
        <p className="text-muted">
          {health.last_success
            ? `All linked accounts were last synced ${stamp(health.last_success)}.`
            : "The linked accounts have not all synced yet."}
        </p>
        {lastRun && (
          <p className="text-muted">
            {lastRun.scoped ? "Last sync of one account" : "Last sync of all accounts"}{" "}
            {stamp(lastRun.at)} ·{" "}
            {lastRun.ok ? (
              `${lastRun.inserted} new, ${lastRun.merged} matched`
            ) : (
              <span className="text-rose-400">needs attention</span>
            )}
          </p>
        )}
        {(lastRun?.error || health.warnings.length > 0) && (
          <details className="mt-2 text-muted">
            <summary className="ui-disclosure-summary list-none min-h-11 cursor-pointer py-2">
              {lastRun?.error ? "Why the last sync needs attention" : "Notes from the bank feed"}
            </summary>
            {lastRun?.error && (
              <p className="mt-2 whitespace-pre-wrap wrap-anywhere">{lastRun.error}</p>
            )}
            {health.warnings.map((warning) => (
              <p className="mt-2 wrap-anywhere" key={warning}>
                {warning}
              </p>
            ))}
          </details>
        )}
        {health.problems.length ||
        health.unverified_coverage.length ||
        health.match_reviews.length ||
        health.balance_drift.length ||
        health.old_pending.length ? (
          <ul className="group-list mt-2" aria-label="Needs attention">
            {health.problems.map((p) => (
              <li key={p.name} className="group-row">
                <span className="ui-status-dot ui-negative" aria-hidden="true" />
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <span className="font-medium">{p.name}</span>
                  <span className="block text-xs text-muted">
                    {p.why}
                    {p.balance_at && ` · bank data from ${stamp(p.balance_at)}`}
                  </span>
                </span>
              </li>
            ))}
            {health.unverified_coverage.map((a) => (
              <li key={a.id} className="group-row">
                <span className="ui-status-dot ui-attention" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{a.name}</span>
                  <span className="block text-xs text-muted">
                    The app has not checked yet how far back this account’s history goes.
                  </span>
                </span>
              </li>
            ))}
            {!!health.match_reviews.length && (
              <li className="group-row">
                <span className="ui-status-dot ui-attention" aria-hidden="true" />
                <span className="flex-1">
                  {health.match_reviews.length} bank{" "}
                  {health.match_reviews.length === 1 ? "entry" : "entries"} may already be in your
                  transactions. Review below.
                </span>
              </li>
            )}
            {health.balance_drift.map((d) => (
              <li key={d.account_id} className="group-row">
                <span className="ui-status-dot ui-attention" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{d.name}</span>
                  <span className="block text-xs text-muted">
                    Bank balance {fmt(d.reported_cents)}, your transactions add up to{" "}
                    {fmt(d.ledger_cents)}. Compare with a statement.
                  </span>
                </span>
              </li>
            ))}
            {!!health.old_pending.length && (
              <li>
                <details>
                  <summary className="group-row">
                    <span className="ui-status-dot ui-attention" aria-hidden="true" />
                    <span className="flex-1">
                      {health.old_pending.length} charge{health.old_pending.length === 1 ? "" : "s"}{" "}
                      still pending after 7 days
                    </span>
                    <span aria-hidden="true" className="disclosure-indicator" />
                  </summary>
                  <ul className="pb-2">
                    {health.old_pending.map((t) => (
                      <li
                        key={t.id}
                        className="flex items-center gap-3 px-4 py-1.5 pl-10 text-xs text-muted"
                      >
                        <span className="min-w-0 flex-1 truncate">{t.memo}</span>
                        <span className="shrink-0">since {fmtDate(t.date)}</span>
                        <span className="shrink-0 tabular-nums">{fmt(t.amount_cents)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            )}
          </ul>
        ) : (
          !health.linked_accounts && (
            <p className="text-muted">No accounts are linked to bank sync yet.</p>
          )
        )}

        {!!importing.length && (
          <details className="mt-2 text-muted">
            <summary className="ui-disclosure-summary list-none min-h-11 cursor-pointer py-2">
              Older history is still importing · {importing.length} date range
              {importing.length === 1 ? "" : "s"}
            </summary>
            <p className="mt-2">
              Each sync imports a little more, as far as the bank feed’s daily request limit allows.
            </p>
            <ul className="mt-2 space-y-1">
              {importing.map((g) => (
                <li key={`${g.account_id}:${g.from}:${g.through}`}>
                  {g.name}: {fmtDate(g.from)} to {fmtDate(g.backfill_before)}
                </li>
              ))}
            </ul>
            <p className="mt-2">
              SimpleFIN may not have all older transactions. Compare these dates with your bank
              statement before entering any missing transactions manually.
            </p>
          </details>
        )}
        {!!statementChecks.length && (
          <details className="mt-2 text-muted">
            <summary className="ui-disclosure-summary list-none min-h-11 cursor-pointer py-2">
              History to compare with statements · {statementChecks.length} date range
              {statementChecks.length === 1 ? "" : "s"}
            </summary>
            <p className="mt-2">
              The bank returned no posted transactions for these dates. Other older ranges will keep
              importing.
            </p>
            <ul className="mt-2 space-y-1">
              {statementChecks.map((g) => (
                <li key={`${g.account_id}:${g.from}:${g.through}`}>
                  {g.name}: {fmtDate(g.from)} to {fmtDate(g.through)}
                </li>
              ))}
            </ul>
          </details>
        )}
        {!!health.account_checks.length && (
          <details className="mt-2 text-muted">
            <summary className="ui-disclosure-summary list-none min-h-11 cursor-pointer py-2">
              Last check of each account
            </summary>
            <ul className="mt-2 space-y-1">
              {health.account_checks.map((a) => (
                <li className="wrap-anywhere" key={a.account_id ?? a.name}>
                  {a.name} ·{" "}
                  {a.recent_success_at
                    ? `recent transactions checked ${stamp(a.recent_success_at)}`
                    : "recent transactions not checked yet"}
                  {a.balance_at && ` · bank balance dated ${stamp(a.balance_at)}`}
                  {a.request_error &&
                    ` · last attempt ${a.checked_at ? stamp(a.checked_at) : ""}: ${a.request_error}`}
                  {a.backfill_error &&
                    a.backfill_checked_at &&
                    health.coverage_gaps.some(
                      (g) =>
                        g.account_id === a.account_id &&
                        a.backfill_from &&
                        a.backfill_through &&
                        g.from <= a.backfill_through &&
                        g.backfill_before >= a.backfill_from,
                    ) &&
                    ` · older history check ${stamp(a.backfill_checked_at)}: ${a.backfill_error}`}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      {health.match_reviews.map((review) => (
        <section key={review.id} className="card space-y-2" aria-label="Possible duplicate">
          <h2 className="font-semibold">Possible duplicate · {review.name}</h2>
          <p className="text-sm">
            Bank: {review.date} · {fmt(review.amount_cents)} ·{" "}
            {review.description || "(no description)"}
            {review.pending ? " · pending" : ""}
          </p>
          <p className="text-sm text-muted">
            This bank entry stays out of your transactions until you decide. Choosing “Same
            transaction” keeps yours, with its notes.
          </p>
          {review.candidate_ids.map((id) => {
            const candidate = candidates.find((t) => t.id === id);
            return (
              candidate && (
                <Form
                  key={id}
                  action={resolveSyncMatch}
                  className="flex flex-wrap items-center gap-2 text-sm"
                >
                  <input type="hidden" name="review" value={review.id} />
                  <input type="hidden" name="candidate" value={id} />
                  <span>
                    Yours: {candidate.date} · {fmt(candidate.amount_cents)} · {candidate.memo}
                  </span>
                  <button className="btn" disabled={review.pending}>
                    Same transaction
                  </button>
                </Form>
              )
            );
          })}
          {review.pending && (
            <p className="text-sm text-muted">
              This bank entry is still pending. You can match it once it posts.
            </p>
          )}
          {review.pending && (
            <Form action={dismissPendingSyncMatch} className="space-y-1">
              <input type="hidden" name="review" value={review.id} />
              <button className="btn">Dismiss pending entry</button>
              <p className="text-xs text-muted">
                If the bank sends this entry again, it will return for review.
              </p>
            </Form>
          )}
          <Form action={resolveSyncMatch}>
            <input type="hidden" name="review" value={review.id} />
            <button className="btn">Different transactions: add the bank entry</button>
          </Form>
        </section>
      ))}
      {feed.map((f) => (
        <Form key={f.id} action={saveAccount} className="card flex flex-wrap items-end gap-2">
          <p className="basis-full text-sm">
            New from your bank: <b>{f.name}</b> ({f.org})
          </p>
          <input type="hidden" name="simplefin_id" value={f.id} />
          <input type="hidden" name="include_pending" value="" />
          <label className="label flex-1">
            Save as
            <input name="name" defaultValue={f.name} className="input" />
          </label>
          <label className="label">
            Type
            <select
              name="kind"
              defaultValue={/card|credit|flex|sapphire/i.test(f.name) ? "credit" : "checking"}
              className="input"
            >
              {["checking", "savings", "credit", "cash", "investment", "other"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label className="label">
            Sync from
            <input
              name="sync_start"
              type="date"
              defaultValue={addDays(today(), -44)}
              className="input"
            />
          </label>
          <button className="btn btn-primary">Link</button>
        </Form>
      ))}
      <AccountsManager
        accounts={accounts.map((a) => ({
          ...a,
          balance_cents: balance.get(a.id)?.balance_cents ?? 0,
          balance_source: balance.get(a.id)?.balance_source,
          balance_complete: balance.get(a.id)?.balance_complete,
          balance_estimated: balance.get(a.id)?.balance_estimated,
        }))}
        frequent={frequent}
      />
    </div>
  );
}

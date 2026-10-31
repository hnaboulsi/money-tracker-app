import type { SyncActivity } from "./sync-state";
import { db, must, type Db } from "./supabase";
type Run = { created_at: string; ok: boolean; recent_ok: boolean | null; feed_accounts: unknown };
const entries = (r: Pick<Run, "feed_accounts">) =>
  Array.isArray(r.feed_accounts)
    ? r.feed_accounts.filter(
        (a): a is Record<string, unknown> => !!a && typeof a === "object" && !Array.isArray(a),
      )
    : null;
// Coverage stores the latest attempt, which can be a failure. Successful run history preserves the previous timestamp.
// The database narrows the runs to ones that could count (so a page is a handful of small rows, not every run's account
// list) and the checks below decide exactly, so the narrowing can only save work, never change the answer.
export async function lastSuccessfulSync(accountId?: string, client?: Db) {
  const supabase = client ?? (await db());
  const page = () =>
    supabase
      .from("sync_runs")
      .select("created_at,ok,recent_ok,feed_accounts")
      .order("created_at", { ascending: false })
      .order("id");
  // newest run in `runs` that passes `counts`, reading further back only while none has
  const newest = async (
    narrow: (q: ReturnType<typeof page>) => ReturnType<typeof page>,
    counts: (r: Run) => boolean,
  ) => {
    // the newest narrowed run nearly always counts, so ask for one first and widen only when reaching further back
    for (let from = 0, size = 1; ; from += size, size = Math.min(size * 10, 100)) {
      const rows = must(await narrow(page()).range(from, from + size - 1)) as Run[];
      const found = rows.find(counts);
      if (found) return found.created_at;
      if (rows.length < size) return null;
    }
  };
  // all accounts: a successful run that wasn't scoped to one account
  const recentSuccess = (r: Run) => r.recent_ok ?? r.ok;
  if (!accountId)
    return newest(
      (q) =>
        q
          .or("recent_ok.eq.true,and(recent_ok.is.null,ok.eq.true)")
          .or(`feed_accounts.is.null,feed_accounts.not.cs.${NOT_SCOPED}`),
      (r) => recentSuccess(r) && !entries(r)?.some((a) => a.scope === "account"),
    );
  const [accounts, coverage] = await Promise.all([
    supabase.from("accounts").select("simplefin_id").eq("id", accountId).range(0, 0).then(must),
    supabase
      .from("sync_coverage")
      .select("recent_success_at")
      .eq("account_id", accountId)
      .range(0, 0)
      .then(must),
  ]);
  if (coverage[0]?.recent_success_at) return coverage[0].recent_success_at;
  const providerId = accounts[0]?.simplefin_id;
  const [byAccount, byProvider] = await Promise.all([
    newest(
      (q) => q.filter("feed_accounts", "cs", JSON.stringify([{ account_id: accountId, ok: true }])),
      (r) =>
        !!entries(r)?.some((a) => a.account_id === accountId && (a.recent_ok ?? a.ok) === true),
    ),
    providerId
      ? newest(
          (q) =>
            q.eq("ok", true).filter("feed_accounts", "cs", JSON.stringify([{ id: providerId }])),
          (r) =>
            r.ok &&
            !!entries(r)?.some((a) => a.id === providerId && (a.recent_ok ?? a.ok) !== false),
        )
      : null,
  ]);
  return byAccount && byProvider
    ? byAccount > byProvider
      ? byAccount
      : byProvider
    : (byAccount ?? byProvider);
}
// PostgREST's quoting for a value with JSON punctuation inside an or=(...) list
const NOT_SCOPED = `"${JSON.stringify([{ scope: "account" }])
  .replace(/\\/g, "\\\\")
  .replace(/"/g, '\\"')}"`;

export async function syncActivity(client: Db): Promise<SyncActivity> {
  const [activity, [last]] = await Promise.all([
    client.rpc("read_sync_activity").then(must),
    client
      .from("sync_runs")
      .select("ok,recent_ok,error,feed_accounts")
      .order("created_at", { ascending: false })
      .order("id")
      .limit(1)
      .then(must),
  ]);
  const live = activity as SyncActivity;
  // A run can be "not ok" only because something needs review; that isn't a failed sync.
  const failed =
    !!last &&
    !last.ok &&
    (last.recent_ok === false || !!entries(last)?.some((a) => a.ok === false));
  return {
    ...live,
    lastError:
      live.latest?.outcome === "interrupted"
        ? "It was interrupted"
        : failed
          ? (last.error ?? "Unknown error")
          : null,
  };
}

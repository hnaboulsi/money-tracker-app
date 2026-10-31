import type { Database } from "./database.types";

type Attempt = Database["public"]["Tables"]["sync_attempts"]["Row"];
export type SyncActivity = {
  active: Attempt | null;
  latest: Attempt | null;
  lastFinishedAt: string | null;
  lastError?: string | null;
};
export type AccountSyncResult = {
  account_id: string;
  name: string;
  ok: boolean;
  recent_ok?: boolean;
  error: string | null;
  inserted: number;
  merged: number;
};
export type SyncResult = {
  error?: string;
  summary?: string;
  inserted?: number;
  accounts?: AccountSyncResult[];
  syncedAt?: string;
  historyPending?: number;
  retryAt?: string;
  lastError?: string | null;
};
export function syncMessage(result: SyncResult) {
  const failed = result.accounts?.filter((a) => !a.ok) ?? [];
  if (failed.length) return failed.map((a) => `${a.name}: ${a.error || "Sync failed"}`).join("; ");
  if (result.error) return result.error;
  if (result.accounts?.some((a) => a.recent_ok === false))
    return "Recent transactions could not be verified for every account.";
  return result.inserted
    ? `${result.inserted} new transaction${result.inserted === 1 ? "" : "s"}`
    : result.historyPending
      ? "Recent check complete. Older history is queued."
      : "Recent check complete";
}
export function syncedAgo(at: string | null | undefined, now = Date.now()) {
  if (!at) return "Not synced yet";
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60000));
  return minutes < 1
    ? "Synced just now"
    : minutes < 60
      ? `Synced ${minutes}m ago`
      : minutes < 1440
        ? `Synced ${Math.floor(minutes / 60)}h ago`
        : `Synced ${Math.floor(minutes / 1440)}d ago`;
}

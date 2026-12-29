import { lastSuccessfulSync } from "@/lib/sync-status";
import { DEMO } from "@/lib/demo";
import { SyncButton } from "@/app/(app)/more/sync-button";

// A page can start the lookup itself (startSyncLookup) alongside its own queries, so it isn't left waiting until the page
// has rendered; without one, the control looks it up here.
export async function SyncControl({
  accountId,
  accountName,
  lastSync,
}: {
  accountId?: string;
  accountName?: string;
  lastSync?: Promise<string | null>;
}) {
  return (
    <SyncButton
      key={accountId ?? "all"}
      accountId={accountId}
      accountName={accountName}
      lastSyncedAt={await (lastSync ?? lastSuccessfulSync(accountId))}
    />
  );
}
export function startSyncLookup(accountId?: string) {
  const lookup = lastSuccessfulSync(accountId);
  // the control awaits it (and a failure reaches the page's error view there); if the page fails first, it goes unread
  lookup.catch(() => {});
  return lookup;
}
// While the last sync time loads: the same control with its caption's space held by a typical caption, so the header
// controls beside it don't slide over when the real one arrives.
export function SyncControlFallback() {
  return DEMO ? null : (
    <div className="ui-sync">
      <button type="button" className="ui-button" disabled>
        Sync now
      </button>
      <span className="ui-caption invisible" aria-hidden="true">
        Synced 12m ago
      </span>
    </div>
  );
}

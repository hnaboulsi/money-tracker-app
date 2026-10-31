"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { syncedAgo, syncMessage, type SyncActivity, type SyncResult } from "@/lib/sync-state";

const POLL_MS = 3000;

const SyncContext = createContext<{
  available: boolean;
  pending: boolean;
  activity: SyncActivity | null;
  seed: (activity: SyncActivity) => void;
  lastSync: Record<string, string>;
  start: (accountId?: string, accountName?: string) => Promise<void>;
} | null>(null);

// available: false where there is no bank to sync with (the demo), which hides the buttons.
export function SyncProvider({
  available = true,
  children,
}: {
  available?: boolean;
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [lastSync, setLastSync] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<{ message: string; failed: boolean }>();
  const [activity, setActivity] = useState<SyncActivity | null>(null);
  const running = useRef(false);
  const known = useRef<SyncActivity | null>(null);
  const following = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const request = useRef<AbortController>(undefined);
  const router = useRouter();

  const observe = useCallback((next: SyncActivity) => {
    // Nothing running on the first read: updating anyway makes React redraw a page that is still streaming in.
    const quiet = !known.current && !next.active;
    known.current = next;
    following.current = !!next.active;
    if (!quiet) setActivity(next);
  }, []);

  // One status read. It repeats only while a sync is running, and a sync that finished elsewhere refreshes the page once.
  const check = useCallback(
    async function read(own = false): Promise<SyncActivity | null> {
      clearTimeout(timer.current);
      request.current?.abort();
      const controller = (request.current = new AbortController());
      let next: SyncActivity | null = null;
      try {
        const response = await fetch("/api/sync/status", {
          signal: controller.signal,
          cache: "no-store",
        });
        if (response.ok) next = await response.json();
      } catch {
        // Keep the last known state; a running sync is read again below.
      }
      if (controller.signal.aborted) return null;
      if (next) {
        const before = known.current,
          followed = following.current;
        observe(next);
        if (
          !own &&
          !running.current &&
          !next.active &&
          before &&
          before.lastFinishedAt !== next.lastFinishedAt
        ) {
          router.refresh();
          if (followed && next.lastError)
            setToast({ message: `Last sync failed: ${next.lastError}`, failed: true });
        }
      }
      if (following.current || running.current)
        timer.current = setTimeout(() => void read(), POLL_MS);
      return next;
    },
    [observe, router],
  );

  // A page that already loaded the status with its data (Accounts) hands it over instead of reading it again.
  const seed = useCallback(
    (next: SyncActivity) => {
      observe(next);
      if (next.active) void check();
    },
    [observe, check],
  );

  useEffect(() => {
    const look = () => {
      if (document.visibilityState !== "hidden") void check();
    };
    look();
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
      clearTimeout(timer.current);
      request.current?.abort();
    };
  }, [check]);

  useEffect(() => {
    if (!toast || toast.failed) return;
    const timer = setTimeout(() => setToast(undefined), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  async function start(accountId?: string, accountName = "Linked accounts") {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setToast(undefined);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void check(), 1000);
    try {
      // Keep the bank request outside the router's transition.
      const response = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId }),
      });
      const result: SyncResult = await response.json();
      if (response.status === 409) {
        // another tab, a scheduled sync or MCP got there first: follow that one
        following.current = true;
        running.current = false;
        await check();
        return;
      }
      if (response.status === 429) {
        setToast(
          result.lastError
            ? { message: `Last sync failed: ${result.lastError}`, failed: true }
            : { message: "Already up to date", failed: false },
        );
        router.refresh();
        await check(true);
        return;
      }
      const failed = !response.ok || !!result.error || !!result.accounts?.some((a) => !a.ok);
      const message = syncMessage(result);
      setToast({
        message: failed && !result.accounts?.length ? `${accountName}: ${message}` : message,
        failed,
      });
      const at = result.syncedAt ?? new Date().toISOString();
      const synced = (result.accounts ?? [])
        .filter((a) => a.ok && a.recent_ok !== false)
        .map((a) => a.account_id);
      if (result.syncedAt) synced.push(accountId ?? "all");
      setLastSync((prev) => ({ ...prev, ...Object.fromEntries(synced.map((key) => [key, at])) }));
      if (!failed || result.accounts?.some((a) => a.ok || a.recent_ok)) router.refresh();
      await check(true);
    } catch {
      running.current = false;
      // A dropped connection doesn't stop the sync itself, so follow it if it is still going.
      if (!(await check())?.active)
        setToast({ message: `${accountName}: Could not reach the server`, failed: true });
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  return (
    <SyncContext.Provider
      value={{ available, pending: pending || !!activity?.active, activity, seed, lastSync, start }}
    >
      {children}
      {toast && (
        <div
          role={toast.failed ? "alert" : "status"}
          className={`ui-toast${toast.failed ? " ui-negative" : ""}`}
        >
          {toast.message}
          {toast.failed && (
            <button type="button" className="ml-3 underline" onClick={() => setToast(undefined)}>
              Dismiss
            </button>
          )}
        </div>
      )}
    </SyncContext.Provider>
  );
}

export function useSync() {
  const sync = useContext(SyncContext);
  if (!sync) throw new Error("SyncButton requires SyncProvider");
  return sync;
}

export function SyncButton({
  accountId,
  accountName,
  lastSyncedAt,
}: {
  accountId?: string;
  accountName?: string;
  lastSyncedAt?: string | null;
}) {
  const sync = useSync();
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  const localAt = sync.lastSync[accountId ?? "all"];
  const at = localAt && (!lastSyncedAt || localAt > lastSyncedAt) ? localAt : lastSyncedAt;

  const syncing = sync.pending;
  if (!sync.available) return null;

  return (
    <div className="ui-sync">
      <button
        type="button"
        className="ui-button"
        disabled={syncing}
        onClick={() => void sync.start(accountId, accountName)}
      >
        {syncing && <span className="ui-spinner" aria-hidden="true" />}
        {syncing ? "Syncing" : "Sync now"}
      </button>
      {/* "12m ago" depends on the moment it is rendered, which can fall in a different minute on the server and in the
        browser; the clock below corrects it within a minute, so a mismatch here is expected and harmless. */}
      <span
        suppressHydrationWarning
        className={`ui-caption${!syncing && (!at || clock - Date.parse(at) > 36 * 3600e3) ? " text-rose-400" : ""}`}
      >
        {syncedAgo(at, clock)}
      </span>
    </div>
  );
}

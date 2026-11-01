"use client";

import { useEffect } from "react";
import { SyncButton, useSync } from "@/app/(app)/more/sync-button";
import type { SyncActivity as Activity } from "@/lib/sync-state";

const sources = {
  automatic: "Automatic sync",
  manual: "Manual sync",
  mcp: "Sync by an AI assistant",
};
const outcomes = {
  running: "running",
  completed: "finished",
  partial: "finished with issues",
  failed: "failed",
  timed_out: "timed out",
  interrupted: "interrupted",
  busy: "skipped because another sync was running",
  cooldown: "skipped because the last one was less than a minute ago",
};

export function SyncActivity({
  initial,
  accounts,
  lastSuccess,
  timeZone,
}: {
  initial: Activity;
  accounts: Record<string, string>;
  lastSuccess: string | null;
  timeZone: string;
}) {
  const { activity, seed } = useSync();
  useEffect(() => seed(initial), [initial, seed]);
  const live = activity ?? initial;
  const run = live.active ?? live.latest;
  const time = (at: string) =>
    new Date(at).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone,
    });
  return (
    <>
      <header className="ui-page-header mb-2">
        <h1>Accounts</h1>
        <SyncButton lastSyncedAt={lastSuccess} />
      </header>
      {run && (
        <p className="text-muted" role="status">
          {sources[run.trigger]} for{" "}
          {run.account_id ? (accounts[run.account_id] ?? "one account") : "all linked accounts"}{" "}
          {outcomes[run.outcome]}
          {run.outcome === "running"
            ? ` since ${time(run.started_at)}`
            : ` at ${time(run.finished_at ?? run.started_at)}`}
          .
        </p>
      )}
    </>
  );
}

import type { Database } from "../database.types";
import type { FeedTxn } from "../match";
import type { Db } from "../supabase";
import type { Coverage, CoverageWrite, Gap, RequestWindow } from "./coverage";
import type { Feed, ProviderIssue } from "./fetch";

// What every step needs to talk to the database.
export type SyncContext = {
  db: Db;
  signal: AbortSignal;
  // Throws once the run has timed out or lost its lease. Called before every write.
  checkpoint: () => Promise<void>;
  token: string;
};

export type LinkedAccount = Pick<
  Database["public"]["Tables"]["accounts"]["Row"],
  | "id"
  | "name"
  | "simplefin_id"
  | "sync_start"
  | "include_pending"
  | "flip_balance"
  | "kind"
  | "balance_at"
>;

// What one run has learned so far. Each step reads it and adds its own findings.
export type SyncRun = {
  accessUrl: string;
  accounts: LinkedAccount[];
  window: RequestWindow;
  feed: Feed;
  issues: ProviderIssue[];
  results: AccountResults;
  transactions: FeedTxn[];
  coverage: Map<string, Coverage>;
  gaps: Gap[];
  coverageWrites: CoverageWrite[];
};

export type AccountResults = ReturnType<typeof trackResults>;

export function trackResults(accounts: LinkedAccount[], signal: AbortSignal) {
  const counts = new Map(accounts.map((a) => [a.id, { inserted: 0, merged: 0 }]));
  // Accounts whose recent transactions were all retrieved.
  const complete = new Set<string>();
  const failures = new Map<string, string>();
  const writeFailures = new Set<string>();
  return {
    counts,
    complete,
    failures,
    writeFailures,
    recentOk: (id: string) => complete.has(id) && !writeFailures.has(id),
    // One account's failed write must not stop the others, but a timeout stops the whole run.
    failWrite(id: string, error: unknown) {
      if (signal.aborted) throw error;
      writeFailures.add(id);
      failures.set(id, (error as Error).message);
    },
  };
}

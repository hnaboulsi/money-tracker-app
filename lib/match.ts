import { createHash } from "node:crypto";
import { addDays, dayDiff } from "./money";

// Purchases money that came in can pay back: up to 120 days earlier (a year when searching by name), and up to a month
// later, because a repayment can arrive before the card charge posts.
export const purchaseWindow = (date: string, searching: boolean) => ({
  from: addDays(date, searching ? -365 : -120),
  to: addDays(date, 31),
});

export const sourceHash = (id: string) => createHash("sha256").update(id, "utf8").digest("hex");

export type FeedTxn = {
  account_id: string;
  source_id: string;
  date: string;
  amount_cents: number;
  description: string;
  pending: boolean;
};
export type BankObservation = Pick<FeedTxn, "date" | "amount_cents" | "description">;
export const observeBank = ({ date, amount_cents, description }: FeedTxn): BankObservation => ({
  date,
  amount_cents,
  description,
});
export type Existing = {
  id: string;
  account_id: string;
  source_id: string | null;
  date: string;
  amount_cents: number;
  memo?: string;
  description?: string | null;
  bank_observed?: BankObservation | null;
  source: string;
  matched_at: string | null;
  pending: boolean;
  stale?: boolean;
  created_at: string;
  linked?: boolean;
};
export type SyncPlan = {
  inserts: FeedTxn[];
  reviews: { feed: FeedTxn; candidate_ids: string[] }[];
  // manual_date is set only for manual entries.
  merges: { id: string; feed: FeedTxn; manual_date: string | null }[];
  // Stored pending rows whose ID arrives posted, and stale rows that came back.
  posts: { id: string; feed: FeedTxn }[];
  // Pending rows missing from a complete account response, with no posted match.
  stale: string[];
  warnings: string[];
};

const normalizedDescription = (value: string | null | undefined) =>
  (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");

// Provider IDs are authoritative. Changed IDs and manual rows need one unique match on both sides.
// complete: accounts whose feed response was whole; only those can prove a pending row disappeared.
export function planSync(
  feed: FeedTxn[],
  existing: Existing[],
  deleted: { account_id: string; source_hash: string }[] = [],
  complete?: Set<string>,
  completeFrom = "",
): SyncPlan {
  const key = (a: string, s: string | null) => `${a}|${s}`;
  const blocked = new Set(deleted.map((d) => key(d.account_id, d.source_hash)));
  feed = feed.filter((f) => !blocked.has(key(f.account_id, sourceHash(f.source_id))));
  const stored = new Map(
    existing.filter((e) => e.source_id).map((e) => [key(e.account_id, e.source_id), e]),
  );
  const inFeed = new Set(feed.map((f) => key(f.account_id, f.source_id)));
  // A posted bank row whose ID left a whole feed: if the same charge arrives under a new ID, the bank reissued its IDs.
  const reissued = (e: Existing) =>
    !e.pending &&
    e.source === "simplefin" &&
    !!e.source_id &&
    !inFeed.has(key(e.account_id, e.source_id)) &&
    (!complete || complete.has(e.account_id));
  const pool = existing.filter(
    (e) =>
      (e.source === "manual" && !e.matched_at) ||
      (e.pending && !inFeed.has(key(e.account_id, e.source_id))) ||
      reissued(e),
  );
  const used = new Set<string>();
  const plan: SyncPlan = {
    inserts: [],
    reviews: [],
    merges: [],
    posts: [],
    stale: [],
    warnings: [],
  };
  const unmatchedFeed = [...feed].filter((f) => !stored.has(key(f.account_id, f.source_id)));
  const eligible = (f: FeedTxn, p: Existing) => {
    const description = normalizedDescription(f.description);
    return (
      !!description &&
      description === normalizedDescription(p.description || p.memo) &&
      p.account_id === f.account_id &&
      p.amount_cents === f.amount_cents &&
      dayDiff(p.date, f.date) <= 5 &&
      (!reissued(p) || (!f.pending && p.date === f.date))
    );
  };
  const candidates = new Map(
    unmatchedFeed.map((f) => [key(f.account_id, f.source_id), pool.filter((p) => eligible(f, p))]),
  );
  const candidateCounts = new Map<string, number>();
  for (const matches of candidates.values())
    for (const p of matches) candidateCounts.set(p.id, (candidateCounts.get(p.id) ?? 0) + 1);

  for (const f of [...feed].sort((a, b) => a.date.localeCompare(b.date))) {
    const e = stored.get(key(f.account_id, f.source_id));
    if (e) {
      if ((e.pending && !f.pending) || e.stale) plan.posts.push({ id: e.id, feed: f });
      continue;
    }
    // CSV history has its own identifiers, so a bank ID alone cannot distinguish a
    // duplicate from another same-value purchase. Hold it for an explicit decision.
    const csvMatches = existing.filter(
      (p) =>
        p.source === "csv" &&
        p.account_id === f.account_id &&
        p.amount_cents === f.amount_cents &&
        dayDiff(p.date, f.date) <= 5,
    );
    if (csvMatches.length) {
      plan.reviews.push({ feed: f, candidate_ids: csvMatches.map((p) => p.id) });
      continue;
    }
    const matches = candidates.get(key(f.account_id, f.source_id)) ?? [];
    const c = matches.length === 1 && candidateCounts.get(matches[0].id) === 1 ? matches[0] : null;
    if (c && !used.has(c.id)) {
      used.add(c.id);
      plan.merges.push({ id: c.id, feed: f, manual_date: c.source === "manual" ? c.date : null });
    } else {
      plan.inserts.push(f);
      if (
        matches.length ||
        pool.some(
          (p) =>
            p.account_id === f.account_id &&
            p.amount_cents === f.amount_cents &&
            dayDiff(p.date, f.date) <= 5,
        )
      ) {
        plan.warnings.push(
          `Left "${f.description || "a bank transaction"}" separate: matching evidence is ambiguous or descriptions differ.`,
        );
      }
    }
  }
  const adopted = plan.merges.filter((m) =>
    existing.some((e) => e.id === m.id && reissued(e)),
  ).length;
  if (adopted)
    plan.warnings.push(
      `The bank changed the ID of ${adopted} transaction(s); your existing rows were kept instead of importing duplicates.`,
    );
  const gone = pool.filter(
    (p) =>
      p.pending &&
      !used.has(p.id) &&
      p.date >= completeFrom &&
      (!complete || complete.has(p.account_id)),
  );
  const linkedGone = gone.filter((g) => g.linked);
  for (const f of [...plan.inserts]) {
    const near = linkedGone.filter(
      (p) =>
        f.account_id === p.account_id &&
        Math.sign(f.amount_cents) === Math.sign(p.amount_cents) &&
        dayDiff(p.date, f.date) <= 5 &&
        (normalizedDescription(f.description) === normalizedDescription(p.description || p.memo) ||
          Math.abs(f.amount_cents - p.amount_cents) <= Math.abs(p.amount_cents) * 0.3),
    );
    if (!near.length) continue;
    plan.inserts.splice(plan.inserts.indexOf(f), 1);
    plan.reviews.push({ feed: f, candidate_ids: near.map((p) => p.id) });
    plan.warnings.push(
      `"${f.description || "A bank charge"}" may be a pending charge with IOUs, refunds or a split that posted at a different amount; match it on Accounts.`,
    );
  }
  plan.stale = gone.filter((p) => !p.linked).map((p) => p.id);
  return plan;
}

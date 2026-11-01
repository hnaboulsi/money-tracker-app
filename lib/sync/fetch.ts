import { dateIn, dayStart, toCents } from "../money";
import type { FeedTxn } from "../match";
import { must } from "../supabase";
import type { SyncContext } from "./context";

type ProviderTxn = {
  id: string;
  posted: number;
  transacted_at?: number;
  amount: string;
  description?: string;
  payee?: string;
  pending?: boolean;
};
export type ProviderHolding = {
  id: string;
  symbol?: string;
  description?: string;
  shares?: string;
  cost_basis?: string;
  market_value?: string;
};
export type ProviderAccount = {
  id: string;
  name: string;
  org?: { name?: string };
  conn_id?: string;
  balance?: string;
  "balance-date"?: number;
  transactions?: ProviderTxn[];
  holdings?: ProviderHolding[];
};
export type ProviderIssue = {
  code: string;
  message: string;
  account_id?: string;
  conn_id?: string;
  org?: string;
  global: boolean;
  advisory?: boolean;
};
export type Feed = { errlist?: unknown; errors?: unknown; accounts: ProviderAccount[] };

type FeedRequest = {
  from: string;
  // Epoch seconds.
  end: number;
  pending: boolean;
  simplefinId?: string | null;
};

class SimplefinRateLimit extends Error {
  constructor(readonly retryAt: string) {
    super("SimpleFIN is limiting requests. The app will wait before trying again.");
  }
}

// False when today's request limit is used up.
export async function reserveRequest(ctx: SyncContext, backfill: boolean) {
  return must(
    await ctx.db
      .rpc("reserve_simplefin_request", { p_token: ctx.token, p_backfill: backfill })
      .abortSignal(ctx.signal),
  );
}

export async function requestFeed(ctx: SyncContext, accessUrl: string, request: FeedRequest) {
  try {
    return await fetchFeed(accessUrl, request, ctx.signal);
  } catch (e) {
    if (e instanceof SimplefinRateLimit) {
      must(
        await ctx.db
          .rpc("defer_simplefin_requests", { p_token: ctx.token, p_retry_at: e.retryAt })
          .abortSignal(ctx.signal),
      );
    }
    throw e;
  }
}

async function fetchFeed(accessUrl: string, request: FeedRequest, signal: AbortSignal) {
  // fetch() refuses URLs with credentials, so move the user:pass into a header.
  const u = new URL(accessUrl);
  const credentials = `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`;
  const auth = "Basic " + Buffer.from(credentials).toString("base64");
  u.username = u.password = "";
  u.pathname = u.pathname.replace(/\/$/, "") + "/accounts";
  u.searchParams.set("start-date", String(dayStart(request.from)));
  u.searchParams.set("end-date", String(request.end));
  if (request.simplefinId) u.searchParams.set("account", request.simplefinId);
  if (request.pending) u.searchParams.set("pending", "1");
  const res = await fetch(u, { headers: { Authorization: auth }, cache: "no-store", signal });
  if (res.status === 429) throw new SimplefinRateLimit(retryTime(res.headers.get("retry-after")));
  if (!res.ok) throw new Error(`SimpleFIN ${res.status}: ${safeProviderText(await res.text())}`);
  const body = (await res.json()) as { accounts?: unknown };
  if (!Array.isArray(body.accounts)) throw new Error("SimpleFIN returned an invalid account list");
  return body as Feed;
}

// Retry-After holds either seconds or a date. Wait at least a minute, or an hour if it is unreadable.
function retryTime(retryAfter: string | null) {
  const now = Date.now();
  const retry =
    retryAfter && /^[0-9]+$/.test(retryAfter)
      ? now + Number(retryAfter) * 1000
      : Date.parse(retryAfter ?? "");
  const readable = Number.isFinite(new Date(retry).getTime());
  return new Date(readable ? Math.max(now + 60_000, retry) : now + 3600_000).toISOString();
}

const safeProviderText = (value: string) =>
  value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/https?:\/\/[^\s/@:]+:[^\s/@]+@/gi, "https://[redacted]@")
    .trim()
    .slice(0, 500);

const unknownIssue = (message: string): ProviderIssue => ({
  code: "unknown",
  message,
  global: true,
});

// The provider reports problems in `errlist` (structured), `errors` (plain text), or both.
export function simplefinIssues(feed: { errlist?: unknown; errors?: unknown }): ProviderIssue[] {
  const issues: ProviderIssue[] = [];
  if (feed.errlist !== undefined) {
    if (!Array.isArray(feed.errlist))
      return [unknownIssue("SimpleFIN returned an unrecognized error response")];
    issues.push(...feed.errlist.map(structuredIssue));
  }
  if (feed.errors !== undefined) {
    if (!Array.isArray(feed.errors))
      issues.push(unknownIssue("SimpleFIN returned an unrecognized legacy error response"));
    else issues.push(...feed.errors.map(textIssue));
  }
  const unique = new Map(
    issues.map((i) => [
      JSON.stringify([i.code, i.message, i.account_id, i.conn_id]),
      { ...i, advisory: isRangeAdvisory(i.message) },
    ]),
  );
  return [...unique.values()];
}

function structuredIssue(raw: unknown): ProviderIssue {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return unknownIssue("SimpleFIN returned an unrecognized error");
  const value = raw as Record<string, unknown>;
  const text = value.msg ?? value.message;
  const account_id = typeof value.account_id === "string" ? value.account_id : undefined;
  const conn_id = typeof value.conn_id === "string" ? value.conn_id : undefined;
  return {
    code: typeof value.code === "string" ? value.code : "unknown",
    message:
      typeof text === "string"
        ? safeProviderText(text)
        : "SimpleFIN reported an account or connection error",
    ...(account_id ? { account_id } : {}),
    ...(conn_id ? { conn_id } : {}),
    global: !account_id && !conn_id,
  };
}

const textIssue = (raw: unknown): ProviderIssue => ({
  code: "legacy",
  message:
    typeof raw === "string"
      ? safeProviderText(raw)
      : "SimpleFIN returned an unrecognized legacy error",
  global: true,
});

// Recognize only this exact recommendation, which does not reject the request. Anything else is a failure.
const isRangeAdvisory = (message: string) =>
  /^Requested date range exceeds recommended range of 45 days\. In the future, this may be capped\.$/i.test(
    message.trim(),
  );

const orgKey = (name?: string) => (name ?? "").trim().toLowerCase();

// Narrows a feed-wide error to one bank when its text names exactly one of the returned banks.
export function scopeIssues(issues: ProviderIssue[], accounts: ProviderAccount[]): ProviderIssue[] {
  const orgs = [...new Set(accounts.map((a) => orgKey(a.org?.name)).filter((o) => o.length >= 3))];
  return issues.map((i) => {
    if (!i.global || i.advisory) return i;
    const named = orgs.filter((o) =>
      new RegExp(`(^|[^a-z0-9])${o.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(
        i.message.toLowerCase(),
      ),
    );
    return named.length === 1 ? { ...i, org: named[0], global: false } : i;
  });
}

export function issueForAccount(
  issues: ProviderIssue[],
  account: { simplefin_id: string | null },
  providerAccount?: ProviderAccount,
  includeUnscoped = false,
) {
  return issues.find(
    (i) =>
      !i.advisory &&
      (i.account_id === account.simplefin_id ||
        (!!i.conn_id && !!providerAccount?.conn_id && providerAccount.conn_id === i.conn_id) ||
        (!!i.org && orgKey(providerAccount?.org?.name) === i.org) ||
        (includeUnscoped && isUnscoped(i, providerAccount))),
  );
}

// An error that cannot be tied to an account doesn't block imports, but coverage and stale marking wait for a clean run.
export const isUnscoped = (i: ProviderIssue, providerAccount?: ProviderAccount) =>
  !i.advisory && (i.global || (!!i.conn_id && !i.account_id && !providerAccount?.conn_id));

// Moving cash into a brokerage's own money-market fund is not spending.
export const isCoreReinvestment = (description = "") =>
  /^REINVESTMENT\b.*\((SPAXX|FDRXX|FZFXX|SPRXX)\)/i.test(description.trim());

// Some banks stamp a posting date as midnight or 04:00 UTC, which is the previous evening in Pacific time.
export function postedDate(epoch: number) {
  const at = new Date(1000 * epoch);
  return epoch % 3600 === 0 && at.getUTCHours() < 8 ? at.toISOString().slice(0, 10) : dateIn(at);
}

export function appendTransactions(
  target: FeedTxn[],
  providerAccount: ProviderAccount,
  account: { id: string; sync_start: string | null; include_pending: boolean },
  bounds: { from: string; through: string },
) {
  for (const t of providerAccount.transactions ?? []) {
    const pending = !!t.pending;
    if (pending && !account.include_pending) continue;
    if (isCoreReinvestment(t.description || t.payee)) continue;
    const date = postedDate(t.posted || t.transacted_at || 0);
    if (account.sync_start && date < account.sync_start) continue;
    if (date < bounds.from || date > bounds.through) continue;
    target.push({
      account_id: account.id,
      source_id: t.id,
      date,
      amount_cents: toCents(t.amount),
      description: (t.description || t.payee || "").trim(),
      pending,
    });
  }
}

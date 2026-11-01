import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { db, serviceDb } from "@/lib/supabase";
import { runSync, SyncDeferred } from "@/lib/sync/run";
import type { SyncResult } from "@/lib/sync-state";
import { syncActivity } from "@/lib/sync-status";

// Vercel cron (vercel.json). Vercel sends Authorization: Bearer $CRON_SECRET.
export async function GET(req: Request) {
  const want = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ""}`),
    got = Buffer.from(req.headers.get("authorization") ?? "");
  // constant-time compare, like the calendar feed, so response timing can't reveal the secret
  if (!process.env.CRON_SECRET || got.length !== want.length || !timingSafeEqual(got, want)) {
    return new Response("Unauthorized", { status: 401 });
  }
  try {
    return Response.json(await runSync(serviceDb(), { trigger: "automatic" }));
  } catch (e) {
    if (e instanceof SyncDeferred)
      return Response.json({ outcome: e.outcome, retryAt: e.retryAt }, { status: 202 });
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  const host = req.headers.get("host") ?? url.host;
  if (req.headers.get("origin") !== `${url.protocol}//${host}`) {
    return Response.json({ error: "Sync must be started from Money Tracker" }, { status: 403 });
  }
  const supabase = await db();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims.sub || data.claims.sub !== process.env.OWNER_ID) {
    return Response.json({ error: "Sign in to sync" }, { status: 401 });
  }
  const input = z
    .object({ accountId: z.uuid().optional() })
    .safeParse(await req.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Choose a valid account" }, { status: 400 });
  if (!process.env.SIMPLEFIN_ACCESS_URL)
    return Response.json(
      { error: "Bank sync is not set up: SIMPLEFIN_ACCESS_URL is not set" },
      { status: 400 },
    );
  try {
    const result = await runSync(supabase, { trigger: "manual", accountId: input.data.accountId });
    return Response.json({
      error: result.error ?? undefined,
      inserted: result.inserted,
      accounts: result.accounts,
      historyPending: result.history_pending,
      syncedAt: result.recent_ok ? new Date().toISOString() : undefined,
    } satisfies SyncResult);
  } catch (e) {
    if (e instanceof SyncDeferred)
      return Response.json(
        {
          error: e.message,
          retryAt: e.retryAt,
          lastError:
            e.outcome === "cooldown" ? (await syncActivity(supabase)).lastError : undefined,
        } satisfies SyncResult,
        {
          status: e.outcome === "busy" ? 409 : 429,
          headers: { "Retry-After": new Date(e.retryAt).toUTCString() },
        },
      );
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

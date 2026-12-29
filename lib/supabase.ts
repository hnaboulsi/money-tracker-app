import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { cookies } from "next/headers";
import type { Database } from "./database.types";
import { DEMO } from "./demo";

// lib/database.types.ts is edited by hand: add new columns and views there (regenerating it breaks the build).
export type Db = SupabaseClient<Database>;
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

// Demo mode: every client below reads the bundled database instead (see demo/README.md).
const demoDb = (): Db =>
  createClient<Database>("http://127.0.0.1", "demo", {
    global: {
      fetch: async (input, init) => (await import("@/demo/server")).demoFetch(input, init),
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });

// The signed-in owner's client; RLS (is_me) applies.
export async function db(): Promise<Db> {
  const store = await cookies();
  if (DEMO) return demoDb();
  return createServerClient<Database>(URL, KEY, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {} // called from a Server Component: the proxy refreshes the session instead
      },
    },
  });
}

// Bypasses RLS. Only for cron sync and the calendar feed, which have no user session.
export const serviceDb = (): Db =>
  DEMO
    ? demoDb()
    : createClient<Database>(URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
        auth: { persistSession: false },
      });

// A client acting as the holder of an OAuth access token (MCP); RLS applies.
export const tokenDb = (token: string, requestSignal?: AbortSignal): Db =>
  DEMO
    ? demoDb()
    : createClient<Database>(URL, KEY, {
        global: {
          headers: { Authorization: `Bearer ${token}` },
          fetch: (input, init) =>
            fetch(input, {
              ...init,
              signal: AbortSignal.any([
                AbortSignal.timeout(15000),
                ...(requestSignal ? [requestSignal] : []),
                ...(init?.signal ? [init.signal] : []),
              ]),
            }),
        },
        auth: { persistSession: false },
      });

// Supabase only returns null data on error, except .maybeSingle() (use maybe() there).
type Res = { data: unknown; error: { message: string } | null };
export function must<R extends Res>(res: R): NonNullable<R["data"]> {
  if (res.error) throw new Error(res.error.message);
  return res.data as NonNullable<R["data"]>;
}
export function maybe<R extends Res>(res: R): R["data"] {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

// An update or delete that matches no row is not an error to Supabase. Call this on a result that ends in .select("id")
// so editing a record that was deleted elsewhere fails instead of reporting "Saved".
export function mustTouch<R extends Res>(res: R, what = "record") {
  const rows = must(res) as unknown[];
  if (!rows.length) throw new Error(`That ${what} no longer exists`);
  return rows;
}

// Escapes % _ and \ so user text is matched literally by like/ilike.
export const likeEscape = (s: string) => s.replace(/[%_\\]/g, "\\$&");

// PostgREST caps responses at 1000 rows; page through everything.
export async function all<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
) {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = must(await page(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// Related-row OR queries can return the same row through different IDs or batches.
// Bound both URL size and concurrent requests, paginate each batch, and merge by identity.
export async function allByIds<T extends { id: string }>(
  ids: readonly string[],
  page: (
    ids: string[],
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
) {
  const unique = [...new Set(ids)],
    rows = new Map<string, T>();
  const batchSize = 40,
    concurrency = 4;
  for (let start = 0; start < unique.length; start += batchSize * concurrency) {
    const chunks: string[][] = [];
    for (
      let offset = start;
      offset < Math.min(unique.length, start + batchSize * concurrency);
      offset += batchSize
    )
      chunks.push(unique.slice(offset, offset + batchSize));
    const batches = await Promise.all(
      chunks.map((chunk) => all((from, to) => page(chunk, from, to))),
    );
    for (const batch of batches) for (const row of batch) rows.set(row.id, row);
  }
  return [...rows.values()];
}

// React cache deduplicates the layout and ledger read within one request.
export const loadBalances = async (supabase: Db) =>
  must(
    await supabase
      .from("account_balances")
      .select(
        "id, name, kind, balance_cents, balance_source, balance_complete, balance_estimated, hidden",
      )
      .order("name"),
  );
export const accountBalances = cache(async () => loadBalances(await db()));

import Papa from "papaparse";
import { zipSync, strToU8 } from "fflate";
import { all, db } from "@/lib/supabase";
import { today } from "@/lib/money";

const TABLES = [
  "accounts",
  "transactions",
  "people",
  "ious",
  "holdings",
  "cards",
  "card_credits",
  "credit_uses",
  "inquiries",
  "points_programs",
  "sync_runs",
  "sync_attempts",
  "change_log",
  "card_statements",
  "card_payments",
  "followups",
  "archive",
  "deleted_sources",
  "investment_snapshots",
  "subscriptions",
  "transaction_allocations",
  "reimbursement_links",
  "flights",
  "travel_credits",
  "travel_credit_uses",
  "trips",
  "trip_items",
  "app_settings",
  "sync_coverage",
  "sync_coverage_gaps",
  "sync_match_reviews",
] as const;

// One CSV per table, zipped. Runs as the signed-in owner (the proxy guards this route; RLS guards the rows).
export async function GET() {
  const supabase = await db();
  const files: Record<string, Uint8Array> = {};
  for (const t of TABLES) {
    // page on a unique key: bulk imports share one created_at, which would skip or repeat rows
    const rows = await all<Record<string, unknown>>((f, to) =>
      (t === "deleted_sources"
        ? supabase.from(t).select("*").order("account_id").order("source_hash")
        : t === "sync_coverage"
          ? supabase.from(t).select("*").order("account_id")
          : supabase.from(t).select("*").order("id")
      ).range(f, to),
    );
    const flat = rows.map((r) =>
      Object.fromEntries(
        Object.entries(r).map(([k, v]) => [
          k,
          v !== null && typeof v === "object" ? JSON.stringify(v) : v,
        ]),
      ),
    );
    // bank text like "- THANK YOU" or "=..." must open as text in a spreadsheet, not as a formula
    files[`${t}.csv`] = strToU8(Papa.unparse(flat.length ? flat : [{}], { escapeFormulae: true }));
  }
  return new Response(Buffer.from(zipSync(files)), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="money-${today()}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}

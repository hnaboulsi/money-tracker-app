import Papa from "papaparse";
import { all, db } from "@/lib/supabase";
import { today } from "@/lib/money";
import { transactionExportRows } from "@/lib/export-rows";

// Every transaction as one readable CSV for a spreadsheet. Runs as the signed-in owner (the proxy guards this route; RLS guards the rows).
// Stale rows (pending charges the bank later dropped) were never real spending, so they stay out.
export async function GET() {
  const supabase = await db();
  const [txns, allocations] = await Promise.all([
    all((f, t) =>
      supabase
        .from("transactions")
        .select(
          "id, date, amount_cents, memo:display_name, description, category, note, spending_type, tags, pending, accounts(name)",
        )
        .eq("stale", false)
        .order("date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(f, t),
    ),
    all((f, t) =>
      supabase
        .from("transaction_allocations")
        .select("transaction_id, category, amount_cents, description")
        .order("transaction_id")
        .order("position")
        .range(f, t),
    ),
  ]);
  // BOM so Excel reads names like "Café" as UTF-8; escapeFormulae so bank text like "- THANK YOU" stays text
  const csv =
    "﻿" + Papa.unparse(transactionExportRows(txns, allocations), { escapeFormulae: true });
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="money-transactions-${today()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

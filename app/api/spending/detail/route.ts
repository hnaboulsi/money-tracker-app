import type { NextRequest } from "next/server";
import { db } from "@/lib/supabase";
import { monthRange } from "@/lib/spending";
import { loadSpendingDetail } from "@/lib/spending-detail-load";

// The Spending drill-down's rows for one top-level category, fetched when a category is opened so the rest of the page
// is not rendered again. Runs as the signed-in owner (the proxy guards this route; RLS guards the rows).
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const month = p.get("month") ?? "",
    group = p.get("group") ?? "";
  try {
    monthRange(month);
  } catch {
    return Response.json({ error: "Choose a valid month" }, { status: 400 });
  }
  const credits = p.get("credits") === "1";
  if ((!group && !credits) || group.length > 200)
    return Response.json({ error: "Choose a category" }, { status: 400 });
  const detail = await loadSpendingDetail(
    await db(),
    month,
    credits ? "" : group,
    p.get("account") ?? "",
    p.get("basis") === "gross",
  );
  return Response.json(detail, { headers: { "Cache-Control": "private, no-store" } });
}

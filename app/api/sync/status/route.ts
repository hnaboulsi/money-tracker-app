import { db } from "@/lib/supabase";
import { syncActivity } from "@/lib/sync-status";

export async function GET() {
  const supabase = await db();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims.sub || data.claims.sub !== process.env.OWNER_ID) {
    return Response.json({ error: "Sign in to view sync status" }, { status: 401 });
  }
  return Response.json(await syncActivity(supabase), {
    headers: { "Cache-Control": "private, no-store" },
  });
}

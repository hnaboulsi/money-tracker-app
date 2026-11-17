// Older MCP clients look for auth-server metadata on the MCP origin; hand them Supabase's.
export async function GET() {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/.well-known/oauth-authorization-server`,
    { cache: "no-store" },
  );
  return new Response(await res.text(), {
    status: res.status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
}

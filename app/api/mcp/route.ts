import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { createClient } from "@supabase/supabase-js";
import { MCP_INSTRUCTIONS } from "@/lib/mcp/instructions";
import { requestContext, withDeadline } from "@/lib/mcp/request";
import { registerTools } from "@/lib/mcp/tool";
import { tools } from "@/lib/mcp/tools";

const LOGGED_METHODS = [
  "initialize",
  "ping",
  "tools/list",
  "tools/call",
  "subscriptions/listen",
  "notifications/initialized",
];

const mcp = createMcpHandler((server) => registerTools(server, tools), {
  serverInfo: { name: "money", version: "2.0.0" },
  instructions: MCP_INSTRUCTIONS,
  maxSubscriptions: 0,
  // Successful requests under two seconds are not logged.
  onEvent(event) {
    if (event.type === "ERROR") return;
    if (
      event.type === "REQUEST_COMPLETED" &&
      (event.duration ?? 0) < 2000 &&
      event.status === "success"
    )
      return;
    console.info("MCP transport", {
      id: requestContext.getStore()?.id,
      event: event.type,
      method: LOGGED_METHODS.includes(event.method) ? event.method : "other",
      durationMs: event.duration,
      status: event.status,
    });
  },
});

// Accept only Supabase-issued tokens for the owner; RLS then applies to every write via tokenDb.
async function verify(req: Request, token?: string) {
  if (!token) return undefined;
  const started = Date.now();
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(8000)]);
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      auth: { persistSession: false },
      global: { fetch: (input, init) => fetch(input, { ...init, signal }) },
    },
  );
  try {
    const { data, error } = await supabase.auth.getClaims(token);
    if (error || !data || data.claims.sub !== process.env.OWNER_ID || !data.claims.client_id)
      return undefined;
    // Check the session as well as the token's signature.
    if ((await supabase.auth.getUser(token)).data.user?.id !== process.env.OWNER_ID)
      return undefined;
    return {
      token,
      clientId: String(data.claims.client_id ?? ""),
      scopes: [],
      expiresAt: data.claims.exp,
    };
  } finally {
    const context = requestContext.getStore();
    if (context && signal.aborted && !req.signal.aborted) context.authTimedOut = true;
    if (signal.aborted || Date.now() - started >= 2000)
      console.warn("MCP authentication", {
        id: context?.id,
        durationMs: Date.now() - started,
        aborted: signal.aborted,
      });
  }
}

const handler = withDeadline(
  withMcpAuth(mcp, verify, {
    required: true,
    resourceMetadataPath: "/.well-known/oauth-protected-resource",
  }),
);
export { handler as GET, handler as POST, handler as DELETE };

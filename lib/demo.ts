// The one place that reads DEMO. Server only.
export const DEMO = process.env.DEMO === "1";

const isLoopback = (url: string) =>
  ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);

// The demo runs on its own bundled database and needs no secrets. Real credentials beside DEMO=1
// mean a misconfigured deployment, so stop instead of guessing which one was intended.
export function demoConflict(env: Record<string, string | undefined>) {
  if (env.DEMO !== "1") return null;
  for (const name of [
    "SUPABASE_SERVICE_ROLE_KEY",
    "SIMPLEFIN_ACCESS_URL",
    "MCP_READER_DATABASE_URL",
  ]) {
    if (env[name]) return `DEMO=1 cannot be combined with ${name}`;
  }
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  if (url && !isLoopback(url)) return "DEMO=1 cannot be combined with a hosted Supabase project";
  return null;
}

const conflict = demoConflict(process.env);
if (conflict) throw new Error(conflict);

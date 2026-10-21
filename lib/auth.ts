export function safeNext(value: string | null | undefined) {
  return value?.startsWith("/") &&
    !value.startsWith("//") &&
    !value.includes("\\") &&
    !/[\x00-\x1f\x7f]/.test(value)
    ? value
    : "/";
}
// Where an MCP client may send the owner's token. Anyone can register a client under any name, so the name proves nothing;
// only the redirect host does. Loopback is the owner's own machine (Claude Code, local testing).
const OAUTH_HOSTS = ["claude.ai", "claude.com", "chatgpt.com"];
// Full callback URLs trusted on their own, without trusting the rest of their host.
const EXACT_REDIRECTS = ["https://agent.meta.ai/api/hatch/oauth/callback"];
export function oauthRedirectHost(uri: string | null | undefined) {
  try {
    const u = new URL(uri ?? "");
    if (EXACT_REDIRECTS.includes(uri ?? "")) return u.hostname;
    if (u.protocol === "https:" && OAUTH_HOSTS.includes(u.hostname)) return u.hostname;
    if (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))
      return u.hostname;
  } catch {}
  return null;
}
export async function googleEnabled() {
  const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
    headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! },
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Could not check sign-in configuration. Try again.");
  const settings = await response.json();
  return settings.external?.google === true;
}

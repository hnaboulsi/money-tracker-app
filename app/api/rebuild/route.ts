import { timingSafeEqual } from "node:crypto";

// Weekly job (vercel.json): redeploys the demo so its made-up data ends near the current date.
export async function GET(req: Request) {
  const { CRON_SECRET: secret, DEPLOY_HOOK_URL: hook } = process.env;
  const received = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return Response.json({ error: "Not authorized" }, { status: 401 });
  }
  if (!hook) return Response.json({ error: "DEPLOY_HOOK_URL is not set" }, { status: 500 });
  const response = await fetch(hook, { method: "POST" });
  return Response.json({ ok: response.ok }, { status: response.ok ? 200 : 502 });
}

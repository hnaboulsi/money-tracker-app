// Disposable loopback-only stack for the browser and MCP tests. Never loads production env files.
// Requires initdb/postgres and postgrest executables. Provider auth is intentionally simulated.
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { createHmac, randomBytes } from "node:crypto";
import postgres from "postgres";
const root = process.cwd();
const work = fs.mkdtempSync(path.join(os.tmpdir(), "money-tracker-test-"));
const pgBin = process.env.PG_BIN;
const pgrst = process.env.POSTGREST_BIN || "postgrest";
const bin = (name) => (pgBin ? path.join(pgBin, name) : name);
const dbURL = "postgresql://postgres@127.0.0.1:54332/postgres";
const children = [];
let gateway;
let db;
const uid = "00000000-0000-4000-8000-000000000001";
const user = {
  id: uid,
  aud: "authenticated",
  role: "authenticated",
  email: "owner@example.test",
  app_metadata: { provider: "email" },
  user_metadata: {},
  created_at: new Date().toISOString(),
};
const secret = randomBytes(48).toString("hex");
const jwt = (role) => {
  const now = Math.floor(Date.now() / 1000);
  const parts = [
    { alg: "HS256", typ: "JWT" },
    {
      sub: uid,
      role,
      client_id: "sandbox",
      aud: "authenticated",
      email: user.email,
      iat: now,
      exp: now + 43200,
    },
  ].map((v) => Buffer.from(JSON.stringify(v)).toString("base64url"));
  parts.push(createHmac("sha256", secret).update(parts.join(".")).digest("base64url"));
  return parts.join(".");
};
const token = jwt("authenticated");
const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54331",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sandbox-publishable-key",
  SUPABASE_SERVICE_ROLE_KEY: jwt("service_role"),
  OWNER_ID: uid,
  TZ_NAME: "America/Los_Angeles",
  CRON_SECRET: "sandbox-cron",
  CALENDAR_TOKEN: "sandbox-calendar",
  SIMPLEFIN_ACCESS_URL: process.env.TEST_STUB_BANK
    ? "http://sandbox:sandbox@127.0.0.1:54331/simplefin"
    : "",
  MCP_READER_DATABASE_URL: "postgresql://mcp_reader:sandbox-reader-pw@127.0.0.1:54332/postgres",
  TEST_DATABASE_URL: dbURL,
  TEST_BASE_URL: "http://127.0.0.1:3000",
};
function run(command, args, name, overrides = {}) {
  const log = fs.openSync(path.join(work, name + ".log"), "a");
  const child = spawn(command, args, {
    cwd: root,
    env,
    stdio: ["ignore", log, log],
    ...overrides,
  });
  children.push(child);
  child.on("error", (e) => console.error(name, e.message));
  return child;
}
async function completed(child) {
  const [code] = await once(child, "exit");
  if (code !== 0) throw Error("Command failed (" + code + "); logs: " + work);
}
async function ready(fn) {
  for (let i = 0; i < 120; i++) {
    try {
      if (await fn()) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error("Service did not become ready; logs: " + work);
}
try {
  await completed(
    run(
      bin("initdb"),
      ["-D", path.join(work, "pgdata"), "-U", "postgres", "-A", "trust", "-E", "UTF8"],
      "initdb",
    ),
  );
  run(
    bin("postgres"),
    ["-D", path.join(work, "pgdata"), "-p", "54332", "-h", "127.0.0.1", "-k", ""],
    "postgres",
  );
  db = postgres(dbURL, { max: 1 });
  await ready(async () => {
    await db`select 1`;
    return true;
  });
  await db.unsafe(fs.readFileSync("supabase/tests/supabase_stub.sql", "utf8"));
  for (const file of fs.readdirSync("supabase/migrations").sort())
    await db.unsafe(fs.readFileSync(path.join("supabase/migrations", file), "utf8"));
  await db.unsafe(
    `create or replace function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid $$; insert into app_owner values ('${uid}'); alter role mcp_reader password 'sandbox-reader-pw';`,
  );
  await completed(run(process.execPath, ["scripts/test-seed.mjs"], "seed"));
  if (process.env.TEST_STUB_BANK) {
    await db.unsafe(
      "create schema bank_stub; create table bank_stub.state(mode text,batch integer); insert into bank_stub.state values ('success',1); create table bank_stub.requests(url text);",
    );
  }
  const config = path.join(work, "postgrest.conf");
  fs.writeFileSync(
    config,
    `db-uri = "${dbURL}"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "${secret}"\nserver-host = "127.0.0.1"\nserver-port = 54334\n`,
  );
  run(pgrst, [config], "postgrest");
  await ready(async () => (await fetch("http://127.0.0.1:54334/")).ok);
  gateway = http.createServer(async (req, res) => {
    const reply = (code, value) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (req.url.startsWith("/simplefin/")) {
      // Private sandbox-only schema, never exposed through the Data API.
      const state = (await db`select mode, batch from bank_stub.state limit 1`)[0];
      await db`insert into bank_stub.requests(url) values(${req.url})`;
      await new Promise((resolve) =>
        setTimeout(resolve, state.mode === "slow" || state.mode === "timeline-slow" ? 9000 : 700),
      );
      if (state.mode === "outage") return reply(503, { error: "Synthetic provider outage" });
      const params = new URL(req.url, "http://localhost").searchParams;
      const selected = params.get("account");
      if (state.mode === "rate") {
        res.writeHead(429, { "Retry-After": "720", "content-type": "application/json" });
        return res.end(JSON.stringify({ error: "Synthetic quota response" }));
      }
      if (state.mode.startsWith("timeline")) {
        const date = new Intl.DateTimeFormat("en-CA", { timeZone: env.TZ_NAME }).format(new Date());
        const today = Date.parse(date + "T20:00:00Z") / 1000;
        return reply(200, {
          accounts: [1, 2, 3]
            .filter((n) => !selected || selected === `synthetic-${n}`)
            .map((n) => ({
              id: `synthetic-${n}`,
              name: `Synthetic Bank ${n}`,
              balance: "1000",
              "balance-date": today - 86400,
              transactions: (state.mode === "timeline-deep" ? [1, 5, 24, 55] : [1, 5, 55])
                .map((days) => ({
                  id: `timeline-${n}-${days}`,
                  posted: today - days * 86400,
                  amount: `-${n}.${days.toString().padStart(2, "0")}`,
                  description: `Synthetic timeline entry ${n} ${days}`,
                }))
                .filter(
                  (t) =>
                    t.posted >= Number(params.get("start-date")) &&
                    t.posted < Number(params.get("end-date")),
                ),
            })),
        });
      }
      const accounts = [1, 2, 3]
        .filter((n) => !selected || selected === `synthetic-${n}`)
        .map((n) => ({
          id: `synthetic-${n}`,
          name: `Synthetic Bank ${n}`,
          balance: "1000.00",
          "balance-date": 1794744000,
          transactions: [
            {
              id: `synthetic-feed-${n}-${state.batch}`,
              posted: 1794672000,
              amount: String(-12.34 - state.batch),
              description: `Synthetic sync purchase ${n} batch ${state.batch}`,
            },
          ],
        }));
      const failed = state.mode === "mixed" ? [2] : state.mode === "multiple" ? [2, 3] : [];
      return reply(200, {
        accounts: accounts.filter((a) => !failed.includes(Number(a.id.split("-").at(-1)))),
        ...(state.mode === "advisory"
          ? {
              errors: [
                "Requested date range exceeds recommended range of 45 days. In the future, this may be capped.",
              ],
            }
          : {}),
        errlist: failed.map((n) => ({
          code: "account-error",
          account_id: `synthetic-${n}`,
          msg: `Synthetic account ${n} unavailable`,
        })),
      });
    }
    if (req.url.startsWith("/auth/v1/")) {
      if (req.url.startsWith("/auth/v1/settings"))
        return reply(200, {
          external: { google: false },
          disable_signup: true,
        });
      if (req.url.startsWith("/auth/v1/token")) {
        let body = "";
        for await (const chunk of req) body += chunk;
        const input = JSON.parse(body);
        if (
          input.email
            ? input.email !== user.email || input.password !== "test-password"
            : input.refresh_token !== "sandbox-refresh"
        )
          return reply(400, { msg: "Invalid login credentials" });
        return reply(200, {
          access_token: token,
          refresh_token: "sandbox-refresh",
          token_type: "bearer",
          expires_in: 43200,
          expires_at: Math.floor(Date.now() / 1000) + 43200,
          user,
        });
      }
      if (req.url.startsWith("/auth/v1/user"))
        return req.headers.authorization === `Bearer ${token}`
          ? reply(200, user)
          : reply(401, { msg: "Invalid token" });
      if (req.url.startsWith("/auth/v1/logout")) return reply(200, {});
      return reply(501, {
        message: "Provider integration excluded from sandbox",
      });
    }
    if (!req.url.startsWith("/rest/v1/")) return reply(404, {});
    const headers = { ...req.headers };
    delete headers.host;
    delete headers["content-length"];
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    try {
      const r = await fetch("http://127.0.0.1:54334/" + req.url.slice("/rest/v1/".length), {
        method: req.method,
        headers,
        body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks),
      });
      res.writeHead(
        r.status,
        Object.fromEntries(
          [...r.headers].filter(([k]) => !["transfer-encoding", "content-encoding"].includes(k)),
        ),
      );
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      reply(502, { message: e.message });
    }
  });
  await new Promise((resolve) => gateway.listen(54331, "127.0.0.1", resolve));
  run(
    process.execPath,
    ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1"],
    "next",
  );
  await ready(async () => (await fetch("http://127.0.0.1:3000/login")).ok);
  console.log("Isolated stack ready. Logs: " + work);
  await completed(
    run(process.execPath, [process.env.TEST_RUNNER || "tests/browser/ui.mjs"], "browser", {
      stdio: "inherit",
    }),
  );
} finally {
  gateway?.closeAllConnections();
  gateway?.close();
  await db?.end({ timeout: 2 });
  for (const child of children.reverse()) child.kill("SIGTERM");
  setTimeout(() => {
    for (const child of children) child.kill("SIGKILL");
  }, 1500).unref();
  console.log("Stopped isolated stack. Logs retained at " + work);
}

// Runs Postgres (PGlite) and PostgREST inside the server function. See demo/README.md.
import { spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import path from "node:path";

const OWNER = "00000000-0000-4000-8000-000000000001"; // also in access.sql
const GENERATED = path.join(/* turbopackIgnore: true */ process.cwd(), "demo", "generated");
const READ_RPCS = ["/rpc/read_sync_activity", "/rpc/transactions_in_category"];
const PREFIX = "/rest/v1";

type Api = { url: string; token: string };

const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

function signToken(secret: string) {
  const body = `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url({ role: "authenticated", sub: OWNER })}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const probe = createServer().once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

async function openDatabase() {
  const [{ PGlite }, { pg_trgm }, { PGLiteSocketServer }, snapshot] = await Promise.all([
    import("@electric-sql/pglite"),
    import("@electric-sql/pglite/contrib/pg_trgm"),
    import("@electric-sql/pglite-socket"),
    readFile(path.join(GENERATED, "snapshot.tar.gz")),
  ]);
  const db = await PGlite.create({ loadDataDir: new Blob([snapshot]), extensions: { pg_trgm } });
  await db.exec("select demo_catch_up()");
  const socket = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0 });
  await socket.start();
  return `postgresql://postgres@${socket.getServerConn()}/postgres?sslmode=disable`;
}

async function start(): Promise<Api> {
  const [uri, port] = await Promise.all([openDatabase(), freePort()]);
  const secret = randomBytes(32).toString("hex");
  const postgrest = spawn(path.join(GENERATED, "postgrest"), [], {
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      NODE_ENV: process.env.NODE_ENV,
      PGRST_DB_URI: uri,
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_POOL: "1", // PGlite is a single session
      PGRST_DB_POOL_MAX_IDLETIME: "86400",
      PGRST_DB_CHANNEL_ENABLED: "false",
      PGRST_DB_PREPARED_STATEMENTS: "false",
      PGRST_DB_CONFIG: "false",
      PGRST_OPENAPI_MODE: "disabled",
      PGRST_JWT_SECRET: secret,
      PGRST_SERVER_HOST: "127.0.0.1",
      PGRST_SERVER_PORT: String(port),
      PGRST_LOG_LEVEL: "error",
    },
  });
  let failure: Error | undefined;
  postgrest.once("error", (error) => {
    failure = error;
  });
  postgrest.once("exit", (code) => {
    failure = new Error(`PostgREST exited with code ${code}`);
    shared.demoApi = undefined; // the next request starts a new pair
  });
  process.once("exit", () => postgrest.kill());

  const api = { url: `http://127.0.0.1:${port}`, token: signToken(secret) };
  for (let attempt = 0; attempt < 400; attempt++) {
    if (failure) throw failure;
    // Without a signal, React would answer every retry in one render with the first response.
    const response = await fetch(`${api.url}/app_settings?select=id`, {
      headers: { Authorization: `Bearer ${api.token}` },
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    if (response?.ok) return api;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  postgrest.kill();
  throw new Error("The demo database did not start");
}

// Next bundles this module separately for pages and for routes; both must share one database.
const shared = globalThis as { demoApi?: Promise<Api> };
function api() {
  shared.demoApi ??= start().catch((error) => {
    shared.demoApi = undefined;
    throw error;
  });
  return shared.demoApi;
}

const refuse = (status: number, message: string) =>
  Response.json({ message, code: "demo", details: null, hint: null }, { status });

// Stands in for the network call in supabase-js. The host in the URL is ignored.
export const demoFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const { pathname, search } = new URL(request.url);
  if (!pathname.startsWith(`${PREFIX}/`)) return refuse(404, "The demo has no sign-in or storage.");
  const target = pathname.slice(PREFIX.length);
  const isRpc = target.startsWith("/rpc/");
  const isRead = isRpc
    ? READ_RPCS.includes(target) && ["GET", "HEAD", "POST"].includes(request.method)
    : ["GET", "HEAD"].includes(request.method);
  if (!isRead) return refuse(403, "This demo is read-only.");

  const { url, token } = await api();
  const headers = new Headers(request.headers);
  headers.delete("apikey");
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(`${url}${target}${search}`, {
    method: request.method,
    headers,
    body: request.method === "POST" ? await request.text() : undefined,
    signal: request.signal,
    cache: "no-store",
  });
};

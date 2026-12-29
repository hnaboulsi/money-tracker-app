// Writes demo/generated: the database snapshot and the PostgREST binary. Runs before `next build`.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { demoSeed, todayInLosAngeles } from "../scripts/demo-seed.mjs";

const POSTGREST = "16.5";
const BUILDS = {
  "linux-x64": [
    "linux-static-x86-64",
    "5099e7ada38f9f6846cd87c14c5f158b7c165f1e9959665ad412e61f4dceba95",
  ],
  "darwin-arm64": [
    "macos-aarch64",
    "d8095cb439de0a3151036df542139e7afca5cebb109ce7f1bae52b3a97e9846a",
  ],
};
const root = path.resolve(import.meta.dirname, "..");
const generated = path.join(root, "demo/generated");
const read = (file) => readFileSync(path.join(root, file), "utf8");

async function installPostgrest() {
  const target = path.join(generated, "postgrest");
  if (existsSync(target)) return;
  const build = BUILDS[`${process.platform}-${process.arch}`];
  if (!build)
    throw new Error(`No PostgREST build is listed for ${process.platform}-${process.arch}`);
  const [name, checksum] = build;
  const url = `https://github.com/PostgREST/postgrest/releases/download/v${POSTGREST}/postgrest-v${POSTGREST}-${name}.tar.xz`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`PostgREST download failed: ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(archive).digest("hex") !== checksum)
    throw new Error("PostgREST checksum does not match");

  const work = mkdtempSync(path.join(generated, "download-"));
  try {
    writeFileSync(path.join(work, "postgrest.tar.xz"), archive);
    execFileSync("tar", ["-xJf", "postgrest.tar.xz"], { cwd: work, stdio: "inherit" });
    chmodSync(path.join(work, "postgrest"), 0o755);
    renameSync(path.join(work, "postgrest"), target);
  } finally {
    rmSync(work, { recursive: true });
  }
}

async function writeSnapshot(date) {
  const db = await PGlite.create({ extensions: { pg_trgm } });
  await db.exec(read("supabase/tests/supabase_stub.sql"));
  for (const file of readdirSync(path.join(root, "supabase/migrations")).sort()) {
    await db.exec(read(`supabase/migrations/${file}`));
  }
  await db.exec(demoSeed({ date })).catch((error) => {
    throw new Error(`Demo seed: ${error.message}`); // the original error repeats the whole seed
  });
  await db.exec(read("demo/access.sql"));
  await db.exec("vacuum analyze");
  const snapshot = await db.dumpDataDir("gzip");
  await db.close();
  writeFileSync(path.join(generated, "snapshot.tar.gz"), Buffer.from(await snapshot.arrayBuffer()));
}

if (process.env.DEMO === "1") {
  const date = process.env.DEMO_DATE ?? todayInLosAngeles();
  mkdirSync(generated, { recursive: true });
  await Promise.all([installPostgrest(), writeSnapshot(date)]);
  console.log(`Demo snapshot written for ${date}`);
}

// @vitest-environment node
import { expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { demoFetch } from "./server";

// None of these reach the database: a refused request returns before it starts.
const db = createClient("http://127.0.0.1", "demo", {
  global: { fetch: demoFetch },
  auth: { persistSession: false },
});
const readOnly = expect.objectContaining({ message: "This demo is read-only." });

it("refuses every kind of write", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const results = await Promise.all([
    db.from("transactions").insert({ memo: "x" }),
    db.from("transactions").upsert({ memo: "x" }),
    db.from("transactions").update({ memo: "x" }).eq("id", id),
    db.from("transactions").delete().eq("id", id),
    db.rpc("log_and_apply", {}),
    db.rpc("restore_archived", {}, { get: true }),
  ]);
  for (const { error, status } of results) {
    expect(status).toBe(403);
    expect(error).toEqual(readOnly);
  }
});

it("offers no sign-in or storage", async () => {
  expect((await demoFetch("http://127.0.0.1/auth/v1/user")).status).toBe(404);
  expect((await demoFetch("https://project.supabase.co/storage/v1/object/x")).status).toBe(404);
});

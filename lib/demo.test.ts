import { expect, it } from "vitest";
import { demoConflict } from "./demo";

it("needs nothing but DEMO=1", () => {
  expect(demoConflict({ DEMO: "1" })).toBeNull();
  expect(
    demoConflict({ DEMO: "1", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" }),
  ).toBeNull();
});

it.each([
  ["SUPABASE_SERVICE_ROLE_KEY", "key"],
  ["SIMPLEFIN_ACCESS_URL", "https://u:p@bridge.test/simplefin"],
  ["MCP_READER_DATABASE_URL", "postgresql://reader@db.test/postgres"],
])("refuses to start beside %s", (name, value) => {
  expect(demoConflict({ DEMO: "1", [name]: value })).toContain(name);
  expect(demoConflict({ [name]: value })).toBeNull();
});

it("refuses to start beside a hosted project", () => {
  expect(
    demoConflict({ DEMO: "1", NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co" }),
  ).toContain("hosted");
  expect(
    demoConflict({ DEMO: "1", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1.example.test" }),
  ).toContain("hosted");
});

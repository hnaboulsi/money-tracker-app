import { readdirSync, readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";

// Owner identity, transient sync leases and rolling request budgets are internal.
const SKIP = ["app_owner", "sync_lease", "sync_request_log"];

test("export covers the current application tables", () => {
  const dir = "supabase/migrations";
  const sql = readdirSync(dir)
    .sort()
    .map((f) => readFileSync(`${dir}/${f}`, "utf8"))
    .join("\n");
  const tables = new Set<string>();
  for (const [, operation, table] of sql.matchAll(/^(create|drop) table (?:public\.)?(\w+)/gim)) {
    if (operation.toLowerCase() === "create") tables.add(table);
    else tables.delete(table);
  }
  const route = readFileSync("app/api/export/route.ts", "utf8");
  const exported = [
    ...route.slice(route.indexOf("TABLES"), route.indexOf("as const")).matchAll(/"(\w+)"/g),
  ].map((m) => m[1]);
  expect(exported.sort()).toEqual([...tables].filter((table) => !SKIP.includes(table)).sort());
});

test("the ZIP can export coverage rows using their actual primary key", async () => {
  const orders: Record<string, string[]> = {};
  vi.doMock("@/lib/supabase", () => ({
    db: async () => ({
      from: (table: string) => {
        const query = {
          select: () => query,
          order: (column: string) => {
            (orders[table] ??= []).push(column);
            return query;
          },
          range: async () => ({ data: [], error: null }),
        };
        return query;
      },
    }),
    all: async (page: (from: number, to: number) => Promise<{ data: unknown[] }>) =>
      (await page(0, 999)).data,
  }));
  try {
    const { GET } = await import("./route");
    const response = await GET();
    expect(response.status).toBe(200);
    expect(orders.sync_coverage).toEqual(["account_id"]);
  } finally {
    vi.doUnmock("@/lib/supabase");
  }
});

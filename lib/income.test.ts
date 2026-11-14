import { expect, it } from "vitest";
import { income } from "./income";
import type { Db } from "./supabase";
const sample = [
  {
    id: "wages",
    date: "2026-04-10",
    amount_cents: 120000,
    spending_type: "income",
    pending: false,
    stale: false,
  },
  {
    id: "refund",
    date: "2026-04-10",
    amount_cents: 2500,
    spending_type: "expense",
    pending: false,
    stale: false,
  },
  {
    id: "pending",
    date: "2026-04-10",
    amount_cents: 700,
    spending_type: "income",
    pending: true,
    stale: false,
  },
  {
    id: "old",
    date: "2026-03-10",
    amount_cents: 3000,
    spending_type: "income",
    pending: false,
    stale: false,
  },
];
const links = [{ id: "l1", deposit_id: "wages", amount_cents: 20000 }];
const fake = (linked: typeof links) =>
  ({
    from(table: string) {
      let rows: Record<string, unknown>[] = table === "reimbursement_links" ? linked : sample;
      const q = {
        select() {
          return q;
        },
        in(k: string, v: unknown[]) {
          rows = rows.filter((r) => v.includes(r[k]));
          return q;
        },
        eq(k: string, v: unknown) {
          rows = rows.filter((r) => r[k] === v);
          return q;
        },
        gte(k: string, v: string) {
          rows = rows.filter((r) => String(r[k]) >= v);
          return q;
        },
        lt(k: string, v: string) {
          rows = rows.filter((r) => String(r[k]) < v);
          return q;
        },
        order() {
          return q;
        },
        range(f: number, t: number) {
          return Promise.resolve({ data: rows.slice(f, t + 1), error: null });
        },
      };
      return q;
    },
  }) as unknown as Db;
const db = fake([]);
it("shares posted income totals without treating positive refunds as wages", async () => {
  const monthly = await income(db, "2026-04");
  expect(monthly.total_cents).toBe(120000);
  expect(monthly.entries.map((r) => r.id)).toEqual(["wages"]);
  expect((await income(db, "2026")).total_cents).toBe(123000);
});
it("counts only the pay part of a deposit that also reimburses purchases", async () => {
  const monthly = await income(fake(links), "2026-04");
  expect(monthly.total_cents).toBe(120000 - 20000);
  expect(monthly.entries[0]).toMatchObject({
    id: "wages",
    amount_cents: 120000,
    reimbursed_cents: 20000,
  });
});
it("rejects invalid income periods before reading the database", async () => {
  await expect(income(db, "2026-13")).rejects.toThrow("valid month");
});

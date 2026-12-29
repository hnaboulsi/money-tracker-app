// @vitest-environment node
// Loads the demo data into the real schema and looks for each case the demo is meant to show.
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { demoSeed, todayInLosAngeles } from "./demo-seed.mjs";

const date = todayInLosAngeles();
let db;
const rows = async (sql) => (await db.query(sql)).rows;
const count = async (from) => Number((await rows(`select count(*) as n from ${from}`))[0].n);

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pg_trgm } });
  await db.exec(readFileSync("supabase/tests/supabase_stub.sql", "utf8"));
  for (const file of readdirSync("supabase/migrations").sort()) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8"));
  }
  await db.exec(demoSeed({ date }));
  await db.exec(readFileSync("demo/access.sql", "utf8"));
  // Read as the demo does, so rows dated after today stay hidden.
  await db.exec(
    `set request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000001"}'; set role authenticated;`,
  );
}, 60_000);
afterAll(() => db?.close());

it("gives the same data for the same seed and date", () => {
  expect(demoSeed({ date: "2026-05-01" })).toBe(demoSeed({ date: "2026-05-01" }));
  expect(demoSeed({ date: "2026-05-01" })).not.toBe(demoSeed({ date: "2026-05-02" }));
});

it("has the planned amount of everything", async () => {
  expect(await count("accounts")).toBe(7);
  expect(await count("transactions")).toBeGreaterThan(1400);
  expect(await count("transactions")).toBeLessThan(1750);
  expect(await count("cards")).toBe(4);
  expect(await count("trips")).toBe(3);
  expect(await count("flights")).toBe(6);
  expect(await count("points_programs")).toBe(2);
  expect(await count("travel_credits")).toBe(4);
  expect(await count("inquiries")).toBe(3);
  expect(await count("archive")).toBe(2);
  expect(await count("uncategorized_transactions")).toBe(5);
  expect(await count("subscriptions")).toBeGreaterThan(4);
  expect(await count("card_credits")).toBe(3);
  const [{ days }] = await rows("select count(distinct date) as days from investment_snapshots");
  expect(Number(days)).toBeGreaterThan(500);
});

it("shows the dinner from the README: $100, less a $40 share and a $10 credit", async () => {
  const spent = await rows(`
    select s.spent_cents from spending_entries s
    where 'Dinner with Maya' in (select note from transactions t where t.id in (s.id, s.refund_of))
    order by s.spent_cents`);
  expect(spent.map((r) => Number(r.spent_cents))).toEqual([-4000, -1000, 10000]);
});

it("has a refund, a card credit, a split purchase and a repaid IOU", async () => {
  expect(await count("transactions where refund_kind = 'refund'")).toBeGreaterThan(0);
  expect(await count("transactions where refund_kind = 'credit'")).toBeGreaterThan(0);
  expect(await count("transaction_allocations")).toBe(2);
  expect(await count("iou_status where status = 'paid'")).toBeGreaterThan(0);
  expect(await count("iou_status where status = 'partial'")).toBe(1);
  expect(await count("iou_status where status = 'unpaid'")).toBe(1);
  expect(await count("reimbursement_links")).toBe(2);
});

it("has a pending charge that later posted at another amount, and two still pending", async () => {
  const [match] = await rows(
    "select original, amount_cents from sync_match_reviews where status = 'matched'",
  );
  expect(match.original.pending).toBe(true);
  expect(match.original.amount_cents).not.toBe(Number(match.amount_cents));
  expect(await count("transactions where pending")).toBe(2);
});

it("has a recent successful sync", async () => {
  const [{ hours }] = await rows(
    "select extract(epoch from now() - max(created_at)) / 3600 as hours from sync_runs where ok",
  );
  expect(Number(hours)).toBeLessThan(30);
});

it("schedules each open statement's payment and has posted the rest", async () => {
  expect(await count("card_statement_status where latest")).toBe(4);
  expect(
    await count("card_statement_status where latest and scheduled_cents = balance_cents"),
  ).toBeGreaterThan(0);
  expect(
    await count("card_statement_status where paid_cents + scheduled_cents <> balance_cents"),
  ).toBe(0);
});

it("keeps bank balances equal to the ledger", async () => {
  const drift = await rows(`
    select a.name from accounts a
    where a.kind <> 'investment' and a.balance_cents <> (
      select sum(amount_cents) from transactions t where t.account_id = a.id and not t.pending)`);
  expect(drift).toEqual([]);
});

it("passes the checks the triggers would have made", async () => {
  await db.exec("reset role");
  try {
    for (const { id } of await rows(
      "select id from transactions where id in (select transaction_id from ious union select deposit_id from reimbursement_links union select transaction_id from transaction_allocations)",
    )) {
      await db.query(
        "select check_purchase_debts($1), check_reimbursement_links($1), check_category_allocations($1)",
        [id],
      );
    }
    for (const { child, column, parent } of await rows(`
      select k.conrelid::regclass as child, a.attname as column, k.confrelid::regclass as parent
      from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
      where k.contype = 'f' and k.connamespace = 'public'::regnamespace`)) {
      expect(
        await count(
          `${child} c where c.${column} is not null and not exists (select 1 from ${parent} p where p.id = c.${column})`,
        ),
        `${child}.${column}`,
      ).toBe(0);
    }
  } finally {
    await db.exec("set role authenticated");
  }
});

it("moves balances forward as days arrive", async () => {
  await db.exec("reset role; select demo_catch_up()");
  const stale = await rows(`select 1 from accounts a join sync_coverage c on c.account_id = a.id
    where a.balance_at < now() - interval '30 hours' or c.recent_success_at <> a.balance_at`);
  const [holdings] = await rows(`select max(abs(a.balance_cents - h.total)) as gap from accounts a
    join (select account_id, sum(market_value_cents) as total from holdings group by 1) h on h.account_id = a.id`);
  await db.exec("set role authenticated");
  expect(stale).toEqual([]);
  expect(Number(holdings.gap)).toBeLessThan(3);
});

it("cannot be written to, even past the read-only fetch", async () => {
  await expect(db.query("update transactions set memo = 'x'")).rejects.toThrow(/permission denied/);
  await expect(db.query("select restore_archived(id) from archive")).rejects.toThrow(
    /permission denied/,
  );
});

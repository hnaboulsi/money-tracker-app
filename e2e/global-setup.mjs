import { chromium } from "@playwright/test";
import postgres from "postgres";
import fs from "node:fs";

const id = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export default async function setup(config) {
  const dbURL = process.env.TEST_DATABASE_URL;
  if (!dbURL || !["127.0.0.1", "localhost"].includes(new URL(dbURL).hostname))
    throw Error("e2e needs the local seeded database");
  const sql = postgres(dbURL, { max: 1 });
  try {
    await sql`insert into transactions ${sql([
      {
        id: id(300),
        account_id: id(2),
        date: "2026-11-05",
        amount_cents: -987654321,
        memo: "TEST VERY LONG MERCHANT NAME INTERNATIONAL SUPERSTORE AND DISTRIBUTION CENTER #000123456789 SPRINGFIELD IL",
        category: "Shopping",
      },
      {
        id: id(301),
        account_id: id(2),
        date: "2026-11-04",
        amount_cents: -6000,
        memo: "Test Split Store",
        category: "Food",
      },
      {
        id: id(303),
        account_id: id(2),
        date: "2026-10-31",
        amount_cents: -777,
        memo: "Test Month End",
        category: "Food",
      },
      {
        id: id(304),
        account_id: id(2),
        date: "2026-12-01",
        amount_cents: -888,
        memo: "Test Month Start",
        category: "Food",
      },
    ])} on conflict do nothing`;
    await sql`insert into transactions ${sql({ id: id(302), account_id: id(2), date: "2026-11-12", amount_cents: 1500, memo: "Test Split Store refund", refund_of: id(301), refund_kind: "refund", category: "Food" })} on conflict do nothing`;
    await sql`insert into transaction_allocations ${sql([
      {
        transaction_id: id(301),
        position: 0,
        category: "Food",
        amount_cents: 4000,
        description: "Groceries",
      },
      {
        transaction_id: id(301),
        position: 1,
        category: "Home",
        amount_cents: 2000,
        description: "Supplies",
      },
    ])} on conflict do nothing`;
  } finally {
    await sql.end();
  }

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage({ baseURL: config.projects[0].use.baseURL });
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("owner@example.test");
  await page.getByLabel("Password", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/");
  fs.mkdirSync("e2e/.auth", { recursive: true });
  await page.context().storageState({ path: "e2e/.auth/owner.json" });
  await browser.close();
}

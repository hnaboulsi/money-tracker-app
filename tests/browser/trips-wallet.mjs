// Trip totals, wallet expiry and text contrast. Runs only against the disposable local stack (npm run test:trips-wallet).
import { chromium, expect } from "@playwright/test";
import postgres from "postgres";
import fs from "node:fs";
import path from "node:path";

const base = process.env.TEST_BASE_URL,
  database = process.env.TEST_DATABASE_URL;
if (
  [base, database].some(
    (url) => !url || !["127.0.0.1", "localhost"].includes(new URL(url).hostname),
  )
)
  throw Error("Disposable loopback app and database required");
const out = process.env.TEST_OUTPUT;
if (out) fs.mkdirSync(out, { recursive: true });
const sql = postgres(database, { max: 1 });
const id = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  headless: true,
  args: ["--no-sandbox", "--no-zygote", "--single-process", "--disable-dev-shm-usage"],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  hasTouch: true,
});
const page = await context.newPage();
page.setDefaultTimeout(15000);
const errors = [],
  results = [];
page.on("pageerror", (e) => errors.push(e.message));
const go = async (route) => {
  await page.goto(base + route, { waitUntil: "networkidle" });
  await expect(page.locator("main")).not.toContainText("Something went wrong");
};
const screenshot = async (name) => {
  if (out) await page.screenshot({ path: path.join(out, name + ".png") });
};
async function check(name, run) {
  try {
    await run();
    results.push({ name, status: "passed" });
    console.log("PASS", name);
  } catch (e) {
    results.push({ name, status: "failed", error: e.message });
    console.log("FAIL", name, e.message);
    await screenshot(name.replace(/[^a-z0-9]/gi, "_"));
  }
}

try {
  await go("/login");
  await page.getByLabel("Email", { exact: true }).fill("owner@example.test");
  await page.getByLabel("Password", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(base + "/");

  await check("Tabs navigate before a slow bank sync finishes", async () => {
    // Include only the timeline feed's one-day-old purchase and avoid a second slow history request.
    await sql`update accounts set simplefin_id='synthetic-1',sync_start=(now() at time zone 'America/Los_Angeles')::date - 3 where id=${id(1)}`;
    await sql`update bank_stub.state set mode='timeline-slow',batch=31`;
    await page.setViewportSize({ width: 390, height: 844 });
    await go("/spending");
    await go("/accounts");
    const runs = async () => Number((await sql`select count(*) from sync_runs`)[0].count);
    const before = await runs();
    await page.getByRole("button", { name: "Sync now", exact: true }).click();
    await expect(page.getByRole("button", { name: "Syncing", exact: true })).toBeDisabled();
    await expect
      .poll(async () => Number((await sql`select count(*) from bank_stub.requests`)[0].count))
      .toBeGreaterThan(0);
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Spending", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: "Spending", exact: true })).toBeVisible({
      timeout: 3000,
    });
    expect(await runs()).toBe(before);
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Points", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: "Points", exact: true })).toBeVisible({
      timeout: 3000,
    });
    expect(await runs()).toBe(before);
    await expect.poll(runs, { timeout: 14000 }).toBe(before + 1);
    await expect(page.getByRole("heading", { name: "Points", exact: true })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "1 new transaction" })).toBeVisible();
  });

  const links = Array.from({ length: 40 }, (_, n) => id(8000 + n));
  await sql`insert into transactions ${sql(links.map((key, n) => ({ id: key, account_id: id(2), date: "2026-11-01", amount_cents: n === 0 ? -10000 : 0, memo: `Batch evidence ${n}`, spending_type: n === 0 ? "expense" : "transfer" })))}`;
  await sql`insert into transactions(id,account_id,date,amount_cents,memo,refund_of) values(${id(8040)},${id(2)},'2026-11-02',1000,'Single refund',${id(8000)})`;
  await sql`insert into trips(id,name,destination,starts_on,ends_on,transaction_ids) values(${id(9000)},'Batch refund test','Batch refund test','2020-01-01','2020-01-02',${links}),(${id(9001)},'Linked receipt','Linked receipt','2020-02-01','2020-02-02',${[id(8040)]})`;

  await check("Cross-batch refund matches trip detail on desktop and mobile", async () => {
    for (const width of [1440, 390, 360]) {
      await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
      await go("/trips");
      const row = page.locator('main a[href="/trips/' + id(9000) + '"]');
      await expect(row).toContainText("$90.00");
      await row.scrollIntoViewIfNeeded();
      await screenshot(`trip-list-${width}`);
      await row.click();
      await page.waitForURL(base + "/trips/" + id(9000));
      await expect(
        page.getByRole("heading", { name: "Batch refund test", exact: true }),
      ).toBeVisible();
      await expect(page.locator("main")).toContainText("1 posted charge, net of posted refunds");
      await expect(page.locator("main")).toContainText("$90.00");
      await expect(page.locator("main")).not.toContainText("$80.00");
      await screenshot(`trip-detail-${width}`);
    }
  });

  await sql`insert into trips(id,name,destination,starts_on,transaction_ids) values(${id(9002)},'Posted only','Posted only','2028-01-01',${[id(12)]}),(${id(9003)},'Pending only','Pending only','2028-02-01',${[id(17)]})`;
  await check("Pending evidence is isolated to its own trip", async () => {
    await go("/trips");
    const posted = page.locator('main a[href="/trips/' + id(9002) + '"]');
    await expect(posted).toContainText("$100.00");
    await expect(posted).not.toContainText("Estimate");
    await expect(page.locator('main a[href="/trips/' + id(9003) + '"]')).toContainText("Estimate");
    await posted.scrollIntoViewIfNeeded();
    await screenshot("trip-pending-isolation");
  });

  const largeIds = Array.from({ length: 300 }, (_, n) => id(10000 + n));
  await sql`insert into transactions ${sql(largeIds.map((key) => ({ id: key, account_id: id(2), date: "2026-11-01", amount_cents: -1, memo: "Large trip evidence", spending_type: "expense" })))}`;
  await sql`insert into trips(id,name,destination,starts_on,transaction_ids) values(${id(9500)},'Large trip','Large trip','2028-03-01',${largeIds})`;
  const flightIds = Array.from({ length: 80 }, (_, n) => id(11000 + n));
  await sql`insert into flights ${sql(flightIds.map((key) => ({ id: key, trip_id: id(9500), date: "2028-03-01", route: "AAA–BBB", cash_cents: 0 })))}`;
  await sql`insert into travel_credit_uses(id,credit_id,flight_id,trip_id,amount_cents,used_on) values(${id(12000)},${id(80)},${flightIds[0]},${id(9500)},100,'2026-11-15')`;
  await check(
    "Large trip detail and MCP keep bounded evidence and unique credit uses",
    async () => {
      await go("/trips/" + id(9500));
      await expect(page.getByRole("heading", { name: "Large trip", exact: true })).toBeVisible();
      await expect(page.locator("main")).toContainText("300 posted charges, net of posted refunds");
      await expect(page.locator("main")).toContainText("$3.00");
      await screenshot("large-trip");
      const auth = await fetch(
        process.env.NEXT_PUBLIC_SUPABASE_URL + "/auth/v1/token?grant_type=password",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "owner@example.test", password: "test-password" }),
        },
      ).then((r) => r.json());
      const response = await fetch(base + "/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${auth.access_token}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "get_trip", arguments: { id: id(9500) } },
        }),
      });
      const body = await response.text();
      const payload = JSON.parse(
        body.startsWith("event:")
          ? body
              .split("\n")
              .find((line) => line.startsWith("data: "))
              .slice(6)
          : body,
      );
      expect(payload.error).toBeUndefined();
      expect(payload.result.isError).not.toBe(true);
      const trip = JSON.parse(payload.result.content[0].text);
      expect(trip.totals).toMatchObject({
        cash_cents: 300,
        credits_cents: 100,
        posted: 300,
        missing: 0,
      });
      expect(trip.uses).toHaveLength(1);
    },
  );

  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: process.env.TZ_NAME || "America/Los_Angeles",
  }).format(new Date());
  const after = (n) =>
    new Date(Date.parse(day + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  await sql`update travel_credits set expires_on=${after(400)} where id=${id(80)}`;
  await sql`insert into travel_credits(id,issuer,type,kind,amount_cents,issued_on,expires_on) values(${id(9600)},'Near expiry','travel','goodwill',2500,${day},${after(30)})`;
  // A far-off expiry is not a warning.
  await check(
    "Wallet expiry line shows only the next date, only within 30 days, in plain text",
    async () => {
      await go("/wallet");
      const line = page.locator("main p", { hasText: /^Next expiry:/ });
      await expect(line).toHaveText(new RegExp("^Next expiry: \\$25\\.00"));
      await expect(line).not.toContainText("$124.00");
      await expect(line).not.toHaveClass(/ui-warning/);
      await screenshot("wallet-expiry");
      await sql`update travel_credits set expires_on=${after(31)} where id=${id(9600)}`;
      await go("/wallet");
      await expect(page.getByText("Near expiry").first()).toBeVisible();
      await expect(line).toHaveCount(0);
    },
  );

  await check(
    "Small tertiary text has readable rendered contrast and responsive layout",
    async () => {
      for (const [width, height] of [
        [1440, 900],
        [1280, 800],
        [390, 844],
        [360, 800],
        [844, 390],
      ]) {
        await page.setViewportSize({ width, height });
        await go("/spending?month=2026-11"); // The seeded purchases are dated in November.
        const measurement = await page
          .locator(".sp-biggest-date")
          .first()
          .evaluate((el) => {
            const numbers = (color) => color.match(/[\d.]+/g).map(Number);
            const fg = numbers(getComputedStyle(el).color),
              bg = numbers(getComputedStyle(document.body).backgroundColor),
              alpha = fg[3] ?? 1;
            const composite = fg.slice(0, 3).map((value, i) => value * alpha + bg[i] * (1 - alpha));
            const luminance = (rgb) =>
              rgb
                .map((v) => v / 255)
                .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
                .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
            const [lighter, darker] = [luminance(composite), luminance(bg)].sort((a, b) => b - a);
            return {
              ratio: (lighter + 0.05) / (darker + 0.05),
              overflow: document.documentElement.scrollWidth > innerWidth,
            };
          });
        expect(measurement.ratio).toBeGreaterThanOrEqual(4.5);
        expect(measurement.overflow).toBe(false);
        console.log("CONTRAST", width, measurement.ratio);
        await screenshot(`spending-${width}`);
      }
    },
  );
  expect(errors).toEqual([]);
} finally {
  if (out)
    fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ results, errors }, null, 2));
  await browser.close();
  await sql.end();
}
if (results.some((result) => result.status === "failed")) process.exitCode = 1;

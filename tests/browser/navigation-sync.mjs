import { chromium, expect as baseExpect, request } from "@playwright/test";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

const base = process.env.TEST_BASE_URL;
const url = process.env.TEST_DATABASE_URL;
if ([base, url].some((value) => !value || new URL(value).hostname !== "127.0.0.1"))
  throw new Error("Loopback sandbox required");
const sql = postgres(url, { max: 1 });
// A tab reads sync status every 3 s while a sync runs; the default 5 s assertion window races that.
const expect = baseExpect.configure({ timeout: 20_000 });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--no-sandbox", "--no-zygote", "--single-process"],
  headless: true,
});
const now = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(
  new Date(),
);
const date = (offset) => new Date(Date.parse(now) + offset * 86400_000).toISOString().slice(0, 10);
const id = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cronHeaders = { authorization: "Bearer sandbox-cron" };
// An idle tab reads the status only when you come back to it.
const refocus = (tab) => tab.evaluate(() => window.dispatchEvent(new Event("focus")));

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(base + "/login");
  await page.getByLabel("Email", { exact: true }).fill("owner@example.test");
  await page.getByLabel("Password", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(base + "/");
  let holdCards;
  let releaseCards;
  const intercepted = new Promise((resolve) => {
    holdCards = resolve;
  });
  const release = new Promise((resolve) => {
    releaseCards = resolve;
  });
  await page.route(
    (url) => url.pathname === "/cards",
    async (route) => {
      const headers = route.request().headers();
      if (headers["next-router-prefetch"] || headers["next-router-segment-prefetch"])
        return route.abort();
      if (route.request().isNavigationRequest()) return route.continue();
      holdCards();
      await release;
      await route.continue();
    },
  );
  try {
    await page.goto(base + "/accounts", { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "Cards", exact: true }).first().click();
    await Promise.race([
      intercepted,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Cards request not observed")), 10_000).unref(),
      ),
    ]);
    await expect(page.locator(".nav-progress.running")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Accounts", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Sync health" })).toBeVisible();
    await expect(page.locator("main [data-placeholder]")).toHaveCount(0);
  } finally {
    releaseCards();
  }
  await expect(page.getByRole("heading", { name: "Cards", exact: true })).toBeVisible();
  await expect(page.locator(".nav-progress")).toHaveCount(0);
  await page.unrouteAll();
  console.log(
    "PASS: slow browser navigation retains the outgoing page and swaps when the target is ready",
  );

  for (const n of [1, 2, 3]) {
    await sql`update accounts set simplefin_id=${"synthetic-" + n},sync_start=${date(n === 3 ? -4 : -75)} where id=${id(n)}`;
    await sql`insert into sync_coverage(account_id,requested_from,requested_through,coverage_from,coverage_through,recent_from,recent_through,recent_success_at,recent_sweep_at,backfill_from,backfill_through,backfill_checked_at,backfill_error)
      values(${id(n)},${date(-15)},${date(-2)},${date(-75)},${date(-2)},${date(-15)},${date(-2)},now()-interval '2 days',now()-interval '2 days',
        ${date(-65)},${date(-12)},now()-interval '2 days','Old range warning')`;
  }
  const [covered] =
    await sql`insert into sync_coverage_gaps(account_id,gap_from,gap_through,backfill_before,reason)
    values(${id(3)},${date(-21)},${date(-6)},${date(-6)},'Outside link start') returning id`;
  const [alreadyRead] =
    await sql`insert into sync_coverage_gaps(account_id,gap_from,gap_through,backfill_before,reason)
    values(${id(1)},${date(-13)},${date(-8)},${date(-8)},'Already checked') returning id`;
  const [older] =
    await sql`insert into sync_coverage_gaps(account_id,gap_from,gap_through,backfill_before,reason)
    values(${id(1)},${date(-65)},${date(-12)},${date(-12)},'Unfinished history') returning id`;
  await sql`insert into sync_coverage_gaps(account_id,gap_from,gap_through,backfill_before,reason,needs_statement)
    values(${id(2)},${date(-35)},${date(-31)},${date(-31)},'Statement check',true)`;
  await sql`update bank_stub.state set mode='timeline-slow'`;
  await page.goto(base + "/accounts");
  const observer = await context.newPage();
  observer.setDefaultTimeout(20_000);
  await observer.goto(base + "/accounts");
  await page.getByRole("button", { name: "Sync now", exact: true }).click();
  await expect(page.getByRole("button", { name: "Syncing", exact: true })).toBeDisabled();
  await expect
    .poll(
      async () =>
        (await sql`select count(*)::int n from sync_attempts where outcome='running'`)[0].n,
    )
    .toBe(1);
  await refocus(observer);
  await expect(observer.getByText(/Manual sync for all linked accounts running/)).toBeVisible();
  await expect(observer.getByRole("button", { name: "Syncing", exact: true })).toBeDisabled();
  await sql`update bank_stub.state set mode='timeline'`;
  const collision = await observer.request.get(base + "/api/sync", { headers: cronHeaders });
  expect(collision.status()).toBe(202);
  expect((await collision.json()).outcome).toBe("busy");
  await page.getByRole("link", { name: "More", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "More", exact: true })).toBeVisible();
  await expect
    .poll(
      async () =>
        (
          await sql`select outcome from sync_attempts where trigger='manual' order by started_at desc limit 1`
        )[0]?.outcome,
      { timeout: 20_000 },
    )
    .toBe("completed");
  await expect(observer.getByText(/All linked accounts were last synced/)).toBeVisible();
  await expect(observer.getByText(/Last sync of all accounts.*new/)).toBeVisible();
  const requests = (await sql`select url from bank_stub.requests order by ctid`).map(
    (row) => new URL(row.url, base).searchParams,
  );
  expect(requests).toHaveLength(2);
  expect(requests[0].get("account")).toBeNull();
  const from = new Date(Number(requests[0].get("start-date")) * 1000);
  expect(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(from)).toBe(
    date(-7),
  );
  expect(requests[1].get("account")).toBe("synthetic-1");
  expect(Number(requests[1].get("end-date")) - Number(requests[1].get("start-date"))).toBeLessThan(
    45 * 86400,
  );
  const gaps =
    await sql`select id,resolved_at,backfill_before::text,needs_statement from sync_coverage_gaps`;
  expect(gaps.find((g) => g.id === covered.id).resolved_at).toBeTruthy();
  expect(gaps.find((g) => g.id === alreadyRead.id).resolved_at).toBeTruthy();
  expect(gaps.find((g) => g.id === older.id).backfill_before).toBe(date(-55));
  expect(gaps.some((g) => g.needs_statement && !g.resolved_at)).toBe(true);
  console.log(
    "PASS: a manual run remains visible in another tab, cron skips overlap, and stale gaps resolve without losing older work",
  );

  const automatic = await observer.request.get(base + "/api/sync", { headers: cronHeaders });
  expect(automatic.ok()).toBe(true);
  expect((await automatic.json()).ok).toBe(true);
  await refocus(observer);
  await expect(observer.getByText(/Automatic sync for all linked accounts finished/)).toBeVisible();
  const automaticRequests = await sql`select url from bank_stub.requests order by ctid offset 2`;
  const automaticStart = new Date(
    Number(new URL(automaticRequests[0].url, base).searchParams.get("start-date")) * 1000,
  );
  expect(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(automaticStart),
  ).toBe(date(-5));
  const duplicates =
    await sql`select source_id from transactions where source_id like 'timeline-%' group by account_id,source_id having count(*)>1`;
  expect(duplicates).toHaveLength(0);
  expect(await sql`select id from transactions where source_id='timeline-3-5'`).toHaveLength(0);
  expect(
    (await sql`select count(*)::int n from transactions where source_id like 'timeline-%'`)[0].n,
  ).toBeGreaterThanOrEqual(5);
  console.log(
    "PASS: the scheduled endpoint advances sync and repeated overlap leaves one row per bank ID",
  );

  await sql`update sync_runs set created_at=created_at-interval '2 minutes'`;
  await observer.reload();
  const beforeScoped = await observer.getByText(/All linked accounts were last synced/).innerText();
  const scoped = await observer.request.post(base + "/api/sync", {
    headers: { origin: base },
    data: { accountId: id(2) },
  });
  expect(scoped.ok()).toBe(true);
  await refocus(observer);
  await expect(observer.getByText(/Manual sync for Test Credit finished/)).toBeVisible();
  await expect(observer.getByText(/All linked accounts were last synced/)).toHaveText(beforeScoped);
  await expect(observer.getByText(/Last sync of one account/)).toBeVisible();
  console.log("PASS: account-only updates are labeled and preserve the all-account timestamp");

  await sql`update bank_stub.state set mode='rate'`;
  expect((await observer.request.get(base + "/api/sync", { headers: cronHeaders })).status()).toBe(
    500,
  );
  const [{ n: beforeRetry }] = await sql`select count(*)::int n from bank_stub.requests`;
  expect((await observer.request.get(base + "/api/sync", { headers: cronHeaders })).status()).toBe(
    500,
  );
  expect((await sql`select count(*)::int n from bank_stub.requests`)[0].n).toBe(beforeRetry);
  await refocus(observer);
  await expect(observer.getByText(/Automatic sync for all linked accounts failed/)).toBeVisible();
  console.log(
    "PASS: SimpleFIN's Retry-After suppresses another network request and the browser reports the failure",
  );

  // The simulated expired attempt must be newer than the preceding failed attempt.
  await expect
    .poll(
      async () =>
        (
          await sql`select clock_timestamp() - max(started_at) > interval '1 second' as ready from sync_attempts`
        )[0].ready,
    )
    .toBe(true);
  const stale = randomUUID();
  await sql`update sync_lease set token=${stale},expires_at=now()-interval '1 second',provider_retry_at=null`;
  await sql`insert into sync_attempts(id,trigger,started_at,expires_at,outcome)
    values(${stale},'automatic',now()-interval '1 second',now()-interval '0.1 second','running')`;
  await observer.reload();
  await expect(
    observer.getByText(/Automatic sync for all linked accounts interrupted/),
  ).toBeVisible();
  await sql`update bank_stub.state set mode='timeline'`;
  expect((await observer.request.get(base + "/api/sync", { headers: cronHeaders })).ok()).toBe(
    true,
  );
  await refocus(observer);
  await expect(observer.getByText(/Automatic sync for all linked accounts finished/)).toBeVisible();
  expect((await sql`select token from sync_lease`)[0].token).toBeNull();
  expect((await sql`select outcome from sync_attempts where id=${stale}`)[0].outcome).toBe(
    "interrupted",
  );
  // A cookie-less API client: a second browser context can take down single-process Chromium when it closes.
  const anonymous = await request.newContext();
  expect((await anonymous.get(base + "/api/sync/status")).status()).toBe(401);
  await anonymous.dispose();
  console.log(
    "PASS: an expired worker is reported as interrupted, the next run recovers, and status requires authentication",
  );

  await sql`update sync_coverage set recent_sweep_at=now()-interval '8 days'`;
  await sql`update bank_stub.state set mode='timeline-deep'`;
  expect((await observer.request.get(base + "/api/sync", { headers: cronHeaders })).ok()).toBe(
    true,
  );
  const [{ n: corrections }] =
    await sql`select count(*)::int n from transactions where source_id='timeline-1-24'`;
  expect(corrections).toBe(1);
  console.log("PASS: the weekly wide check imports a late posting outside the routine overlap");

  // Transactions pages: the same button on "all accounts" and on one account.
  const button = (tab, name) => tab.getByRole("button", { name, exact: true });
  const caption = (tab) => tab.locator(".ui-sync .ui-caption").first();
  await sql`update sync_runs set created_at=created_at-interval '2 minutes'`;
  await sql`update sync_coverage set recent_success_at=now()-interval '3 hours'`;
  await sql`update bank_stub.state set mode='timeline-slow'`;
  await page.goto(base + "/");
  await observer.goto(base + "/spending");
  await button(page, "Sync now").click();
  await expect(button(page, "Syncing")).toBeDisabled();
  await expect
    .poll(
      async () =>
        (await sql`select count(*)::int n from sync_attempts where outcome='running'`)[0].n,
    )
    .toBe(1);
  await observer.goto(base + "/?account=" + id(2));
  await expect(button(observer, "Syncing")).toBeDisabled();
  await observer.reload();
  await expect(button(observer, "Syncing")).toBeDisabled();
  await expect(button(observer, "Sync now")).toBeEnabled();
  await expect(caption(observer)).toHaveText("Synced just now");
  await expect(observer.locator(".ui-toast")).toHaveCount(0);
  await expect(button(page, "Sync now")).toBeEnabled();
  console.log(
    "PASS: a second tab and a reload both show a running sync, then update by themselves",
  );

  await button(observer, "Sync now").click();
  await expect(
    observer.getByRole("status").filter({ hasText: "Already up to date" }),
  ).toBeVisible();
  await expect(observer.locator(".ui-toast.ui-negative")).toHaveCount(0);
  await expect(observer.locator(".ui-toast")).toHaveCount(0);
  await page
    .locator('nav[aria-label="Accounts"]')
    .getByRole("link", { name: /Test Credit/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Test Credit" })).toBeVisible();
  await expect(caption(page)).toHaveText("Synced just now");
  console.log(
    "PASS: pressing again within a minute is a plain message, and a full sync shows on one account's page",
  );

  // The second tab hasn't noticed this sync, so its button is still live when pressed.
  await sql`update sync_runs set created_at=created_at-interval '2 minutes'`;
  await page.goto(base + "/");
  await observer.goto(base + "/");
  await sql`update bank_stub.state set mode='slow'`;
  await button(page, "Sync now").click();
  await expect
    .poll(
      async () =>
        (await sql`select count(*)::int n from sync_attempts where outcome='running'`)[0].n,
    )
    .toBe(1);
  await button(observer, "Sync now").click();
  await expect(button(observer, "Syncing")).toBeDisabled();
  await expect(observer.locator(".ui-toast")).toHaveCount(0);
  await expect(button(observer, "Sync now")).toBeEnabled();
  console.log("PASS: pressing while another tab syncs follows that sync without an error");

  await sql`update sync_runs set created_at=created_at-interval '2 minutes'`;
  await sql`update sync_coverage set recent_success_at=now()-interval '3 hours'`;
  await sql`update bank_stub.state set mode='mixed'`;
  await page.goto(base + "/");
  await button(page, "Sync now").click();
  const alert = page.locator('.ui-toast[role="alert"]');
  await expect(alert).toContainText("Synthetic account 2 unavailable");
  await page.waitForTimeout(4000);
  await expect(alert).toBeVisible();
  await button(page, "Sync now").click();
  await expect(alert).toContainText("Last sync failed:");
  for (const [n, text] of [
    [1, "Synced just now"],
    [2, "Synced 3h ago"],
  ]) {
    await page.goto(base + "/?account=" + id(n));
    await expect(caption(page)).toHaveText(text);
  }
  console.log("PASS: one failing account stays red, keeps its old time, and the others update");
} finally {
  await browser.close();
  await sql.end();
}

// Layout, scrolling and interaction checks. Runs only against the disposable local stack (npm run test:ui).
import { chromium, expect } from "@playwright/test";
import postgres from "postgres";
import fs from "node:fs";
import path from "node:path";
import { seedVisualFixtures } from "./visual-fixtures.mjs";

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
// Long merchant names, 200+ rows, empty accounts, refunds: stress data.
await seedVisualFixtures(sql);

const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const results = [],
  errors = [];
async function context(options) {
  const ctx = await browser.newContext(options);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
  await page.goto(base + "/login");
  await page.getByLabel("Email", { exact: true }).fill("owner@example.test");
  await page.getByLabel("Password", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(base + "/", { timeout: 120000 });
  return { ctx, page };
}
const go = async (page, route) => {
  await page.goto(base + route, { waitUntil: "networkidle", timeout: 120000 });
  await expect(page.locator("main")).not.toContainText("Something went wrong");
};
async function check(name, run, page) {
  try {
    await run();
    results.push({ name, status: "passed" });
    console.log("PASS", name);
  } catch (e) {
    results.push({ name, status: "failed", error: e.message });
    console.log("FAIL", name, e.message.slice(0, 400));
    if (out && page)
      await page
        .screenshot({
          path: path.join(out, name.replace(/[^a-z0-9]/gi, "_").slice(0, 80) + ".png"),
        })
        .catch(() => {});
  }
}
const only = process.env.UI_SHARD;
const routes = [
  "/",
  "/spending",
  "/points",
  "/cards",
  "/more",
  "/accounts",
  "/investments",
  "/net-worth",
  "/wallet",
  "/trips",
  "/trips/" + id(70),
  "/people",
  "/people/" + id(20),
  "/archive",
  "/inquiries",
  "/credits",
  "/subscriptions",
  "/benefits",
  "/add",
  "/t/" + id(10),
];

// Desktop
if (only !== "phone") {
  const { ctx, page } = await context({ viewport: { width: 1440, height: 900 } });
  await check(
    "1440: no page scrolls sideways",
    async () => {
      for (const route of routes) {
        await go(page, route);
        if (out && ["/", "/spending"].includes(route))
          await page.screenshot({
            path: path.join(out, `${page.viewportSize().width}-${route.slice(1) || "ledger"}.png`),
          });
        expect([
          route,
          await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        ]).toEqual([route, 0]);
      }
    },
    page,
  );
  // Every page starts at the same left edge at any window width, so the title doesn't jump sideways when switching tabs.
  for (const width of [1440, 1920])
    await check(
      `${width}: every page title starts at the same left edge`,
      async () => {
        await page.setViewportSize({ width, height: 900 });
        const lefts = new Map();
        for (const route of routes) {
          await go(page, route);
          lefts.set(
            route,
            Math.round(
              await page
                .locator("main h1")
                .first()
                .evaluate((e) => e.getBoundingClientRect().left),
            ),
          );
        }
        expect(new Set(lefts.values()).size, JSON.stringify(Object.fromEntries(lefts))).toBe(1);
      },
      page,
    );
  // List and dashboard pages share one centered column, and the tabs start at the content's edge, not the window's.
  for (const width of [1440, 2200])
    await check(
      `${width}: every page is centered and its title lines up with the tabs`,
      async () => {
        await page.setViewportSize({ width, height: 900 });
        for (const route of routes) {
          await go(page, route);
          const m = await page.evaluate(() => {
            const main = document.querySelector("main").getBoundingClientRect();
            const col = document
              .querySelector(".ui-page-navigation, .ui-page, .spending-page")
              .getBoundingClientRect();
            const tab = document.querySelector("main nav[aria-label=Main] a");
            return {
              offCenter: Math.round((col.left + col.right) / 2 - (main.left + main.right) / 2),
              tabToTitle: Math.round(
                tab.getBoundingClientRect().left +
                  parseFloat(getComputedStyle(tab).paddingLeft) -
                  document.querySelector("main h1").getBoundingClientRect().left,
              ),
            };
          });
          expect([route, m]).toEqual([route, { offCenter: 0, tabToTitle: 0 }]);
        }
      },
      page,
    );
  await page.setViewportSize({ width: 1440, height: 900 });
  await check(
    "1440: a hovered row shows its checkbox over the icon without moving the row",
    async () => {
      await go(page, "/");
      const row = page.locator(".ui-transaction-summary").nth(1);
      const before = await row.locator(".ui-row-copy").boundingBox();
      await row.hover();
      await expect(row.locator(".row-select")).toHaveCSS("opacity", "1");
      expect((await row.locator(".ui-row-copy").boundingBox()).x).toBe(before.x);
      await row.locator(".row-select input").click();
      await expect(page.getByText("1 selected")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByText("1 selected")).toHaveCount(0);
    },
    page,
  );
  // Otherwise the badge sticks out from under the checkbox as a clipped circle.
  await check(
    "1440: a hovered refund row hides its refund badge behind the checkbox",
    async () => {
      await go(page, "/?q=Synthetic%20partial%20receipt");
      const row = page.locator(".ui-transaction-summary", { hasText: "Synthetic partial receipt" });
      await expect(row.locator(".ui-icon-badge")).toBeVisible();
      await row.hover();
      await expect(row.locator(".row-select")).toHaveCSS("opacity", "1");
      await expect(row.locator(".ui-icon-badge")).toBeHidden();
    },
    page,
  );
  // Longer ranges can be mostly the dashed line from before tracking started.
  await check(
    "1440: the investment chart opens on the last month",
    async () => {
      await go(page, "/investments");
      await expect(
        page
          .getByRole("navigation", { name: "Investment range" })
          .getByRole("button", { pressed: true }),
      ).toHaveText("1M");
    },
    page,
  );
  // A partial amount, so the exact-amount refund autolink doesn't link it first.
  await check(
    "1440: the ledger's link suggestion is shown on an uncategorized refund",
    async () => {
      await sql`insert into transactions(id,account_id,date,amount_cents,memo) values(${id(4100)},${id(2)},'2026-11-11',1500,'Test Market return') on conflict do nothing`;
      await go(page, "/?q=Test%20Market%20return");
      const row = page.locator(".ui-transaction", { hasText: "Test Market return" });
      await expect(row).toContainText("Suggested:");
      await row.locator("summary").click();
      await expect(row.getByRole("button", { name: /^Link this as a/ })).toBeVisible();
    },
    page,
  );
  // The disclosure arrows on Cash received and Credits used must not push their amounts left of the annual fees amount.
  await check(
    "1440: a card's credit totals share one right edge",
    async () => {
      await sql`insert into transactions(id,account_id,date,amount_cents,memo,category,refund_kind) values
      (${id(4200)},${id(2)},'2026-11-04',-9500,'Annual fee','Credit Card Annual Fee',null),
      (${id(4201)},${id(2)},'2026-11-05',5000,'Perk cash back','Credit Card Annual Fee',null),
      (${id(4202)},${id(2)},'2026-11-06',3000,'Dining credit',null,'credit') on conflict do nothing`;
      await go(page, "/credits");
      const rights = await page
        .locator("main section", { hasText: "Test Rewards Card" })
        .locator(".group-list .tabular-nums")
        .evaluateAll((els) =>
          els
            .filter((e) => e.closest(".group-list > .group-row, .group-list > details > summary"))
            .map((e) => Math.round(e.getBoundingClientRect().right)),
        );
      expect(rights.length).toBe(3);
      expect(new Set(rights).size, JSON.stringify(rights)).toBe(1);
    },
    page,
  );
  // Links and captions in a panel line up with the inset of the row above them.
  for (const width of [1440, 390])
    await check(
      `${width}: text in an expanded row keeps the panel's inset`,
      async () => {
        await page.setViewportSize({ width, height: 900 });
        const bad = [];
        for (const route of [
          "/credits",
          "/wallet",
          "/cards",
          "/benefits",
          "/subscriptions",
          "/inquiries",
          "/accounts",
          "/people/" + id(20),
          "/trips/" + id(70),
          "/t/" + id(10),
        ]) {
          await go(page, route);
          for (let depth = 0; depth < 3; depth++) {
            await page.evaluate(() =>
              document.querySelectorAll("main details:not([open])").forEach((d) => {
                d.open = true;
              }),
            );
            await page.waitForTimeout(80);
          }
          bad.push(
            ...(await page.evaluate(
              (route) =>
                [...document.querySelectorAll("main :is(.group-list, .ui-list, .card)")].flatMap(
                  (panel) => {
                    const edge = panel.getBoundingClientRect().left;
                    const found = [],
                      walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
                    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                      const e = node.parentElement,
                        text = document.createRange();
                      if (
                        !node.textContent.trim() ||
                        e.closest(".sr-only, option, dialog, [popover]") ||
                        !e.checkVisibility()
                      )
                        continue;
                      text.selectNodeContents(node);
                      const box = text.getBoundingClientRect();
                      if (box.width && box.left - edge < 11)
                        found.push(
                          `${route} "${node.textContent.trim().slice(0, 40)}" ${Math.round(box.left - edge)}px`,
                        );
                    }
                    return found;
                  },
                ),
              route,
            )),
          );
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        expect(bad).toEqual([]);
      },
      page,
    );
  await check(
    "1440: Try again on a failed page fetches the page again",
    async () => {
      // A missing transaction id renders not-found; a malformed one makes the database call fail, which is the error view.
      await page.goto(base + "/t/not-a-uuid", { waitUntil: "networkidle" });
      const heading = page.getByText(/Something went wrong|Not found/).first();
      await expect(heading).toBeVisible();
      if (await page.getByRole("button", { name: "Try again" }).count()) {
        const requests = [];
        page.on("request", (r) => requests.push(r.url()));
        await page.getByRole("button", { name: "Try again" }).click();
        await page.waitForLoadState("networkidle");
        expect(
          requests.some((u) => u.includes("/t/not-a-uuid")),
          "retry should request the page from the server",
        ).toBe(true);
      }
    },
    page,
  );
  // Next.js scrolls the page section into view, not the document, which would land a page opened from a scrolled list
  // ~100px down with the tabs hidden. Back must still return to the same place in the list.
  await check(
    "1440: a page opened from a scrolled list starts at the top, and Back returns to the same place",
    async () => {
      for (let round = 0; round < 3; round++) {
        await go(page, "/");
        await page.evaluate(() => scrollTo(0, 1900));
        await page.waitForTimeout(200);
        const summaries = page.locator(".ui-transaction-summary");
        let i = 0;
        for (; i < 80; i++) {
          const b = await summaries.nth(i).boundingBox();
          if (b && b.y > 200) break;
        }
        const row = summaries.nth(i);
        await row.click();
        const before = await page.evaluate(() => scrollY);
        await row.locator("..").getByRole("link", { name: "Open transaction" }).click();
        await page.waitForURL(/\/t\//);
        await page.waitForLoadState("networkidle");
        expect(await page.evaluate(() => scrollY)).toBe(0);
        await page.goBack();
        await page.waitForURL(base + "/");
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(400);
        expect(Math.abs((await page.evaluate(() => scrollY)) - before)).toBeLessThan(4);
      }
    },
    page,
  );
  // Accounts with only activity (no bank balance) have no known total.
  await check(
    "1440: account groups without a known balance show no total instead of $0",
    async () => {
      await go(page, "/");
      const checking = page.locator('aside a[href="/?group=checking"]');
      await expect(checking).toContainText("—");
      await expect(checking).not.toContainText("$0");
      await go(page, "/accounts");
      await expect(page.locator("main summary", { hasText: /^Checking/ })).toContainText("—");
    },
    page,
  );
  // Node and Chrome format Intl compact notation differently ("$120.0" vs "$120"), which would fail hydration.
  await check(
    "1440: pages hydrate cleanly with the sidebar collapsed",
    async () => {
      const hydration = [];
      const listen = (e) => {
        if (/Hydration|did not match|didn't match/i.test(e.message))
          hydration.push(`${page.url()}: ${e.message.slice(0, 120)}`);
      };
      page.on("pageerror", listen);
      // Net worth here is the investment account's holdings. Totals Node formats differently: $120 ("$120.0"),
      // $2,000 ("$2.0K"), $125,000 ("$125.0K"); and one both format the same ($1,340).
      const holdings =
        await sql`select id, market_value_cents from holdings where account_id=${id(3)} order by id`;
      const labels = [];
      try {
        for (const dollars of [120, 2000, 125000, 1340]) {
          await sql`update holdings set market_value_cents = case when id=${holdings[0].id} then ${dollars * 100} else 0 end where account_id=${id(3)}`;
          await go(page, "/");
          await page.getByRole("button", { name: "Collapse account sidebar" }).click();
          for (const route of ["/more", "/cards", "/t/" + id(10)]) await go(page, route);
          labels.push(await page.locator('aside a[aria-label^="Net worth"]').innerText());
          await page.getByRole("button", { name: "Expand account sidebar" }).click();
        }
      } finally {
        for (const h of holdings)
          await sql`update holdings set market_value_cents=${h.market_value_cents} where id=${h.id}`;
      }
      page.off("pageerror", listen);
      expect(labels).toEqual(["$120", "$2K", "$125K", "$1.3K"]);
      expect(hydration).toEqual([]);
    },
    page,
  );
  await check(
    "1440: an investment account's back link is the standard one",
    async () => {
      await go(page, "/investments?account=" + id(3));
      await expect(page.locator("main a.ui-back-link", { hasText: "Investments" })).toBeVisible();
    },
    page,
  );
  await check(
    "1440: a card's Add statement opens in place with that card chosen, every time",
    async () => {
      await go(page, "/cards");
      await page.evaluate(() => {
        window.__samePage = true;
      });
      const add = page
        .locator(".ui-list")
        .filter({ hasText: "not added" })
        .locator("a, button")
        .filter({ hasText: /^Add$/ })
        .first();
      for (let i = 0; i < 2; i++) {
        await add.click();
        const dialog = page.locator("dialog[open]");
        await expect(dialog).toBeVisible();
        expect(await dialog.locator('select[name="account_id"]').inputValue()).toBe(id(2));
        expect(
          await dialog
            .locator("label")
            .first()
            .evaluate((l) => [getComputedStyle(l).textAlign, getComputedStyle(l).fontWeight]),
        ).toEqual(["start", "400"]);
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      }
      expect(await page.evaluate(() => window.__samePage)).toBe(true);
      await page.getByRole("button", { name: "+ Add statement", exact: true }).click();
      expect(
        await page.locator("dialog[open] h2").evaluate((h) => getComputedStyle(h).textTransform),
      ).toBe("none");
      await page.keyboard.press("Escape");
    },
    page,
  );
  await ctx.close();
}

// Phone (touch, no hover)
if (only !== "desktop") {
  const { ctx, page } = await context({
    viewport: { width: 400, height: 860 },
    hasTouch: true,
    isMobile: true,
  });
  await check(
    "400: no page scrolls sideways",
    async () => {
      for (const route of routes) {
        await go(page, route);
        if (out && ["/", "/spending"].includes(route))
          await page.screenshot({
            path: path.join(out, `${page.viewportSize().width}-${route.slice(1) || "ledger"}.png`),
          });
        expect([
          route,
          await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        ]).toEqual([route, 0]);
      }
    },
    page,
  );
  // The page's bottom padding includes the safe area, so the tab bar can't cover its end on phones with a home indicator.
  await check(
    "400: the end of every page clears the tab bar",
    async () => {
      for (const route of ["/", "/more", "/points", "/accounts", "/people/" + id(20)]) {
        await go(page, route);
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForTimeout(150);
        const { last, nav } = await page.evaluate(() => {
          const main = document.querySelector("main");
          // content of a closed <details> still reports a box in Chromium, but isn't shown
          const shown = (e) =>
            !e.closest(".ledger-float") &&
            [...document.querySelectorAll("details:not([open])")].every(
              (d) => !d.contains(e) || d.querySelector(":scope > summary").contains(e),
            );
          const items = [...main.querySelectorAll("*")].filter(
            (e) =>
              e.getBoundingClientRect().height > 0 &&
              getComputedStyle(e).position !== "fixed" &&
              shown(e),
          );
          return {
            last: Math.max(...items.map((e) => e.getBoundingClientRect().bottom)),
            nav: document.querySelector('nav[aria-label="Main"].fixed').getBoundingClientRect().top,
          };
        });
        expect([route, last <= nav + 1]).toEqual([route, true]);
      }
    },
    page,
  );
  // iPhone Safari zooms into any focused field under 16px and leaves the page shifted sideways.
  await check(
    "400: text fields are at least 16px on touch screens",
    async () => {
      // Includes Spending, whose account picker has its own font size.
      for (const route of ["/", "/add", "/people", "/accounts", "/spending", "/t/" + id(10)]) {
        await go(page, route);
        const small = await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              "input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea",
            ),
          ]
            .filter(
              (e) =>
                e.getBoundingClientRect().width > 0 &&
                parseFloat(getComputedStyle(e).fontSize) < 16,
            )
            .map((e) => e.outerHTML.slice(0, 120)),
        );
        expect([route, small]).toEqual([route, []]);
      }
      await go(page, "/");
      await page.locator(".ui-transaction-summary").first().tap();
      await page
        .getByRole("button", { name: /^(Set|Edit) note for/ })
        .first()
        .tap();
      expect(
        parseFloat(
          await page
            .locator('input[aria-label^="Note for"]')
            .evaluate((e) => getComputedStyle(e).fontSize),
        ),
      ).toBeGreaterThanOrEqual(16);
    },
    page,
  );
  await check(
    "400: search and transfers share a row and preserve each other across filters",
    async () => {
      await go(page, "/");
      const search = page.getByRole("searchbox");
      const show = page.getByRole("link", { name: "Show transfers", exact: true });
      const hide = page.getByRole("link", { name: "Hide transfers", exact: true });
      const box = await search.boundingBox(),
        toggle = await show.boundingBox();
      expect(Math.abs(box.y - toggle.y)).toBeLessThan(5);
      expect(toggle.height).toBeGreaterThanOrEqual(44);
      await search.fill("unusually");
      await expect(page).toHaveURL(/q=unusually/);
      await show.tap();
      await expect(page).toHaveURL(/transfers=1/);
      await expect(search).toHaveValue("unusually");
      await hide.tap();
      await expect(page).not.toHaveURL(/transfers=1/);
      await expect(page.locator(".ui-transaction-summary").first()).toBeVisible();
      await search.press("Escape");
      await expect(page).not.toHaveURL(/q=unusually/);
    },
    page,
  );
  // On phones, checkboxes appear only in Select mode, so rows don't lose a 44px column to them.
  await check(
    "400: Select mode selects rows by tapping them, and rows give no space to hidden checkboxes",
    async () => {
      await go(page, "/");
      await expect(page.locator(".row-select").first()).toHaveCSS("opacity", "0");
      const tileX = await page
        .locator(".ui-transaction-summary .ui-icon-tile")
        .first()
        .evaluate((e) => e.getBoundingClientRect().left);
      expect(tileX).toBeLessThan(40);
      await page.getByRole("button", { name: "Select", exact: true }).tap();
      await page.locator(".ui-transaction-summary").nth(0).tap();
      await page.locator(".ui-transaction-summary").nth(1).tap();
      await expect(page.getByText("2 selected")).toBeVisible();
      expect(await page.locator("details[data-acc][open]").count()).toBe(0);
      await page.getByRole("button", { name: "Cancel", exact: true }).tap();
      await expect(page.getByText("2 selected")).toHaveCount(0);
      await expect(page.locator(".row-select").first()).toHaveCSS("opacity", "0");
      // tapping a row's icon selects just that row and turns on Select mode
      await page.locator(".ui-transaction .row-select").nth(2).tap(); // it sits invisibly over the icon
      await expect(page.getByText("1 selected")).toBeVisible();
      await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Clear selection" }).tap();
    },
    page,
  );
  await check(
    "400: long merchant names wrap to at most two lines and amounts stay whole",
    async () => {
      await go(page, "/?q=unusually");
      const title = page.locator(".ui-tx-title").first();
      const { height, line } = await title.evaluate((e) => ({
        height: e.getBoundingClientRect().height,
        line: parseFloat(getComputedStyle(e).lineHeight),
      }));
      expect(height).toBeLessThanOrEqual(line * 2 + 1);
      const amount = page.locator(".ui-transaction-summary .ui-row-value").first();
      expect(await amount.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    },
    page,
  );
  await check(
    "400: the ledger loads without visible layout shift",
    async () => {
      await page.addInitScript(() => {
        window.__cls = 0;
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
        }).observe({ type: "layout-shift", buffered: true });
      });
      await go(page, "/");
      await page.waitForTimeout(800);
      expect(await page.evaluate(() => window.__cls)).toBeLessThan(0.1);
    },
    page,
  );
  await check(
    "400: scrolling a long ledger and opening a row keeps the scroll position",
    async () => {
      await go(page, "/");
      await page.evaluate(() => scrollTo(0, 2400));
      await page.waitForTimeout(200);
      const row = page.locator(".ui-transaction-summary").nth(20);
      await row.scrollIntoViewIfNeeded();
      const before = await page.evaluate(() => scrollY);
      await row.tap();
      await page.waitForTimeout(200);
      expect(Math.abs((await page.evaluate(() => scrollY)) - before)).toBeLessThan(4);
    },
    page,
  );
  // Form wraps its fields in a display: contents fieldset; the .ui-form rules must still apply inside it, or
  // Save becomes a full-height grid column that squeezes every field.
  await check(
    "400: dialog forms lay out their fields in two columns with the Save button below them",
    async () => {
      for (const [route, opener] of [
        ["/points", "+ Add flight"],
        ["/trips", "+ New trip"],
        ["/subscriptions", "+ Add subscription"],
        ["/investments?account=" + id(3), "+ Add holding"],
      ]) {
        await go(page, route);
        await page.getByRole("button", { name: opener }).tap();
        const dialog = page.locator("dialog[open]");
        await expect(dialog).toBeVisible();
        const { button, labels } = await dialog.evaluate((d) => {
          const form = d.querySelector("form.ui-form");
          const b = [...form.querySelectorAll("button")].at(-1).getBoundingClientRect();
          const ls = [...form.querySelectorAll("label")]
            .filter((l) => l.getBoundingClientRect().height > 0)
            .map((l) => l.getBoundingClientRect());
          return {
            button: { h: b.height, top: b.top },
            labels: {
              maxBottom: Math.max(...ls.map((l) => l.bottom)),
              minWidth: Math.min(...ls.map((l) => l.width)),
              formWidth: form.getBoundingClientRect().width,
            },
          };
        });
        expect([route, button.h <= 60]).toEqual([route, true]);
        expect([route, button.top >= labels.maxBottom - 1]).toEqual([route, true]);
        expect([route, labels.minWidth >= labels.formWidth / 2 - 16]).toEqual([route, true]);
        await page.keyboard.press("Escape");
      }
    },
    page,
  );
  await check(
    "400: the Accounts drawer keeps the page where it was and locks it while open",
    async () => {
      await go(page, "/");
      await page.evaluate(() => scrollTo(0, 600));
      await page.evaluate(() => document.querySelector('button[aria-haspopup="dialog"]').click());
      await expect(page.locator("dialog.drawer[open]")).toBeVisible();
      expect(await page.evaluate(() => scrollY)).toBe(600);
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe(
        "hidden",
      );
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog.drawer[open]")).toHaveCount(0);
      expect(await page.evaluate(() => scrollY)).toBe(600);
    },
    page,
  );
  await ctx.close();
}

await browser.close();
await sql.end();
if (out) fs.writeFileSync(path.join(out, "ui.json"), JSON.stringify({ results, errors }, null, 2));
if (errors.length) console.log("Page errors:\n" + errors.join("\n"));
const failed = results.filter((r) => r.status === "failed");
console.log(`${results.length - failed.length}/${results.length} passed`);
if (failed.length || errors.length) process.exit(1);

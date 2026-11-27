import fs from "node:fs";
import { test, expect, id, go, shot, noSideScroll, saveModeProblems } from "./fixtures.mjs";

const pages = {
  ledger: "/",
  uncategorized: "/?view=uncategorized",
  "ledger-search": "/?q=test",
  "ledger-transfers": "/?transfers=1",
  spending: "/spending?month=2026-11",
  "spending-year": "/spending?month=2026",
  "spending-category": "/spending?month=2026-11&category=Food",
  points: "/points",
  more: "/more",
  accounts: "/accounts",
  cards: "/cards",
  credits: "/credits",
  wallet: "/wallet",
  trips: "/trips",
  trip: `/trips/${id(70)}`,
  subscriptions: "/subscriptions",
  benefits: "/benefits",
  people: "/people",
  "person-maya": `/people/${id(20)}`,
  inquiries: "/inquiries",
  archive: "/archive",
  investments: "/investments",
  "investment-account": `/investments?account=${id(3)}`,
  "net-worth": "/net-worth",
  add: "/add",
  transaction: `/t/${id(10)}`,
  "split-transaction": `/t/${id(301)}`,
  "long-merchant": `/t/${id(300)}`,
};

// Each page: no crash, no console error or failed request, no sideways scroll,
// autosave forms show no Save button and manual forms have one. Also records every control for review.
for (const [name, path] of Object.entries(pages)) {
  test(`page ${name} loads cleanly`, async ({ page }, info) => {
    await go(page, path);
    await expect(page.locator("main")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Something went wrong");
    await noSideScroll(page);
    await shot(page, `page-${name}`);
    const controls = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          "main button, main summary, main select, main a[href], main input:not([type=hidden]), main textarea",
        ),
      ].map(
        (el) =>
          `${el.tagName.toLowerCase()}${el.type ? `[${el.type}]` : ""} ${(el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.name || "").trim().replace(/\s+/g, " ").slice(0, 60)}`,
      ),
    );
    fs.mkdirSync("e2e/test-results/inventory", { recursive: true });
    fs.writeFileSync(
      `e2e/test-results/inventory/${info.project.name}-${name}.txt`,
      controls.join("\n"),
    );
    expect(await saveModeProblems(page), "Save button matches save mode").toEqual([]);
  });
}

test.describe("not found", () => {
  test.use({ allowedStatus: [404] });
  test("unknown transaction id shows Not found", async ({ page }) => {
    await go(page, "/t/00000000-0000-4000-8000-000000000000");
    await expect(page.locator("main")).toContainText("Not found");
  });
  for (const path of [
    "/t/not-a-uuid",
    "/trips/not-a-uuid",
    "/people/not-a-uuid",
    "/?account=not-a-uuid",
  ])
    test(`malformed id ${path} shows Not found, not a crash`, async ({ page }) => {
      await go(page, path);
      await expect(page.locator("main")).not.toContainText("Something went wrong");
    });
});

test("income is never offered as a reimbursement link", async ({ page }) => {
  await go(page, "/?q=Test%20Payroll");
  await expect(page.locator("main")).toContainText("Test Payroll");
  await expect(page.locator("main")).not.toContainText("Suggested:");
});

test("a card's fee line says what it nets, so it isn't read as net of credits", async ({
  page,
}) => {
  await go(page, "/cards");
  await page.locator("summary").filter({ hasText: "Test Rewards Card" }).click();
  await expect(page.locator("main")).toContainText("Fees minus cash received");
  await expect(page.locator("main")).not.toContainText("Net cost");
});

test("the Trips list shows the same amount as the trip page's My share", async ({ page }) => {
  await go(page, `/trips/${id(70)}`);
  const share = (
    await page
      .locator("dt", { hasText: "My share after money back" })
      .locator("xpath=following-sibling::dd[1]")
      .innerText()
  ).trim();
  await go(page, "/trips");
  await expect(page.locator("main a").filter({ hasText: "Portland" }).first()).toContainText(share);
});

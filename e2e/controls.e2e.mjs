import { test, expect, id, go, shot, noSideScroll } from "./fixtures.mjs";

// Every "+ Add …" button opens its dialog, the dialog fits the screen, and both Close and Escape dismiss it without saving.
const addButtons = {
  "/cards": ["+ Add card", "+ Add statement"],
  "/wallet": ["+ Add credit", "+ Add benefit"],
  "/subscriptions": ["+ Add subscription"],
  "/trips": ["+ New trip"],
  "/points": ["+ Add program", "+ Add flight"],
  "/investments": ["+ Add holding"],
};
for (const [path, labels] of Object.entries(addButtons))
  for (const label of labels)
    test(`${path} "${label}" opens, and Close and Escape both cancel`, async ({ page }) => {
      await go(page, path);
      const trigger = page.getByRole("button", { name: label, exact: true });
      await trigger.click();
      const dialog = page.locator("dialog[open]");
      await expect(dialog).toBeVisible();
      await noSideScroll(page);
      const box = await dialog.boundingBox();
      expect(box.x + box.width, "dialog fits the window").toBeLessThanOrEqual(
        page.viewportSize().width + 1,
      );
      await shot(page, `open-${path}-${label}`);
      await dialog.getByRole("button", { name: `Close ${label}` }).click();
      await expect(dialog).toHaveCount(0);
      await trigger.click();
      await expect(page.locator("dialog[open]")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    });

// Every disclosure on a page opens and closes, and an open one never makes the page scroll sideways.
const disclosurePages = [
  "/",
  "/accounts",
  "/cards",
  "/wallet",
  "/trips/" + id(70),
  "/people/" + id(20),
  "/points",
  "/subscriptions",
  "/benefits",
  "/inquiries",
  "/investments?account=" + id(3),
  "/t/" + id(10),
];
for (const path of disclosurePages)
  test(`${path} every disclosure opens and closes`, async ({ page }) => {
    await go(page, path);
    const summaries = page.locator("main summary:visible");
    const count = Math.min(await summaries.count(), 12);
    for (let i = 0; i < count; i++) {
      const summary = summaries.nth(i);
      const details = summary.locator("xpath=..");
      await summary.scrollIntoViewIfNeeded();
      const wasOpen = (await details.getAttribute("open")) !== null;
      await summary.click();
      if (!wasOpen) {
        await expect(details, `disclosure ${i} opens`).toHaveAttribute("open", "");
        await noSideScroll(page);
        if (i < 4) await shot(page, `open-${path}-disclosure-${i}`);
        await summary.click();
        await expect(details, `disclosure ${i} closes`).not.toHaveAttribute("open", "");
      }
    }
  });

test("sidebar collapse is remembered after reload", async ({ page }) => {
  test.skip(page.viewportSize().width < 1024, "desktop sidebar only");
  await go(page, "/");
  await page.getByRole("button", { name: "Collapse account sidebar" }).click();
  await expect(page.getByRole("button", { name: "Expand account sidebar" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Expand account sidebar" })).toBeVisible();
  await page.getByRole("button", { name: "Expand account sidebar" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Collapse account sidebar" })).toBeVisible();
});

test("phone Accounts drawer opens and closes", async ({ page }) => {
  test.skip(page.viewportSize().width >= 1024, "phone drawer only");
  await go(page, "/");
  await page.getByRole("button", { name: /^Accounts$/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, "open-accounts-drawer");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("ledger filters: search, transfers toggle, uncategorized tab", async ({ page }) => {
  await go(page, "/");
  const search = page.getByRole("searchbox").first();
  await search.fill("Test Hotel");
  await expect(page).toHaveURL(/q=Test\+Hotel|q=Test%20Hotel/);
  await expect(page.locator("main")).toContainText("Test Hotel");
  await expect(page.locator("main")).not.toContainText("Test Market");
  await search.press("Escape");
  await expect(page.locator("main")).toContainText("Test Market");
  await page.getByRole("link", { name: "Show transfers" }).click();
  await expect(page).toHaveURL(/transfers=1/);
  await page.getByRole("link", { name: /^Uncategorized \(\d+\)$/ }).click();
  await expect(page).toHaveURL(/view=uncategorized/);
  await expect(page.locator("main")).not.toContainText("Test Hotel");
});

test("spending controls: period menu, month and year Go, account dropdown, basis, chevrons", async ({
  page,
}) => {
  await go(page, "/spending?month=2026-11");
  const menu = page.locator("summary").filter({ hasText: "November 2026" });
  await menu.click();
  await shot(page, "open-spending-period-menu");
  const month = page.locator("input[type=month]:visible");
  await month.fill("2026-10");
  await month.press("Enter");
  await expect(page).toHaveURL(/month=2026-10/);
  await page.getByRole("link", { name: "Next month" }).click();
  await expect(page).toHaveURL(/month=2026-11/);
  await page.getByRole("link", { name: "Previous month" }).click();
  await expect(page).toHaveURL(/month=2026-10/);
  await page.getByRole("combobox", { name: "Account" }).selectOption({ label: "Test Credit" });
  await expect(page).toHaveURL(new RegExp(`account=${id(2)}`));
  await page.getByRole("link", { name: "Before refunds" }).click();
  await expect(page).toHaveURL(/basis=gross/);
  await page.getByRole("link", { name: "Net", exact: true }).click();
  await expect(page).not.toHaveURL(/basis=gross/);
});

test("spending category drill-down opens, steps between categories, and closes with Escape", async ({
  page,
}) => {
  await go(page, "/spending?month=2026-11");
  await page.locator(".sp-category-card").getByText("Food", { exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Test Market");
  await shot(page, "open-spending-drilldown");
  await noSideScroll(page);
  await dialog.getByRole("button", { name: /^Next category/ }).click();
  await expect(dialog).not.toContainText("Test Market");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("investments range buttons switch the chart range", async ({ page }) => {
  await go(page, "/investments");
  for (const range of ["3M", "YTD", "1Y", "ALL", "1M"]) {
    await page.getByRole("button", { name: range, exact: true }).click();
    await expect(page.getByRole("button", { name: range, exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  }
});

test("net worth months open into days", async ({ page }) => {
  await go(page, "/net-worth");
  await page.locator("#months tbody a").last().click();
  await expect(page.locator("#day-balances")).toContainText("Net worth");
  for (const range of ["1M", "3M", "1Y", "ALL"]) {
    await page.getByRole("link", { name: range, exact: true }).click();
    await expect(page.getByRole("link", { name: range, exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
  }
});

test("a flick closes the Accounts drawer, and a small drag does not", async ({ page }) => {
  test.skip(page.viewportSize().width >= 1024, "phone drawer only");
  await go(page, "/");
  await page.getByRole("button", { name: "Accounts", exact: true }).tap();
  const drawer = page.locator("dialog.drawer");
  await expect.poll(async () => (await drawer.boundingBox()).x).toBe(0);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: x == null ? [] : [{ x, y: 400 }] });
  await touch("touchStart", 300);
  for (const x of [285, 275, 270]) {
    await touch("touchMove", x);
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(150);
  await touch("touchEnd");
  await expect.poll(async () => (await drawer.boundingBox()).x).toBe(0);
  await expect(drawer).toHaveAttribute("open", "");
  await touch("touchStart", 300);
  for (const x of [270, 230, 180, 120]) await touch("touchMove", x);
  await touch("touchEnd");
  await expect(drawer).not.toHaveAttribute("open", "");
});

test("a tapped row does not stay highlighted", async ({ page }) => {
  test.skip(page.viewportSize().width >= 1024, "touch only");
  await go(page, "/");
  const row = page.locator(".ui-transaction-summary").nth(1);
  const background = () => row.evaluate((el) => getComputedStyle(el).backgroundColor);
  const before = await background();
  await row.tap({ position: { x: 200, y: 20 } });
  await expect(row.locator("xpath=..")).toHaveAttribute("open", "");
  await expect.poll(background).toBe(before);
});

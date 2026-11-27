import { test as base, expect } from "@playwright/test";
import fs from "node:fs";

export { expect };
export const id = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const test = base.extend({
  allowedStatus: [[], { option: true }],
  page: async ({ page, allowedStatus }, provide) => {
    const problems = [];
    page.on("console", (m) => {
      const status = Number(/status of (\d+)/.exec(m.text())?.[1]);
      if (m.type() === "error" && !allowedStatus.includes(status))
        problems.push(`console error: ${m.text().slice(0, 300)}`);
    });
    page.on("pageerror", (e) => problems.push(`page error: ${e.message.slice(0, 300)}`));
    // Aborted requests are Next cancelling prefetches when a navigation starts, not failures.
    page.on("requestfailed", (r) => {
      const why = r.failure()?.errorText ?? "";
      if (!/ERR_ABORTED/.test(why))
        problems.push(`request failed: ${r.method()} ${r.url()} ${why}`);
    });
    page.on("response", (r) => {
      if (r.status() >= 400 && !allowedStatus.includes(r.status()))
        problems.push(`HTTP ${r.status()}: ${r.request().method()} ${r.url()}`);
    });
    // Vercel Analytics is not part of the app under test, and its host refuses local requests.
    await page.route("https://va.vercel-scripts.com/**", (r) =>
      r.fulfill({ contentType: "text/javascript", body: "" }),
    );
    await provide(page);
    expect(problems, "console errors or failed network requests").toEqual([]);
  },
});

export async function go(page, path) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
}

export async function shot(page, name) {
  const width = page.viewportSize().width;
  fs.mkdirSync("e2e/screenshots", { recursive: true });
  await page.screenshot({
    path: `e2e/screenshots/${width}-${name.replace(/[^a-z0-9-]+/gi, "-").toLowerCase()}.png`,
    fullPage: true,
  });
}

export async function noSideScroll(page) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: innerWidth,
  }));
  expect(
    scroll,
    `page scrolls sideways (${scroll}px content in a ${width}px window)`,
  ).toBeLessThanOrEqual(width);
}

export const isPhone = (page) => page.viewportSize().width < 1024;

// Autosave forms (data-autosave) must not show a Save button; manual forms must show one.
export async function saveModeProblems(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("main form")].flatMap((f) => {
      const visible = (el) =>
        !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) &&
        getComputedStyle(el).visibility !== "hidden";
      if (!visible(f)) return [];
      const buttons = [...f.querySelectorAll("button")].filter(visible);
      const save = buttons.filter((b) => /^(save|save changes)$/i.test(b.textContent.trim()));
      const name =
        f.getAttribute("aria-label") ||
        f.querySelector("label,legend")?.textContent?.trim().slice(0, 40) ||
        f.outerHTML.slice(0, 80);
      if (f.hasAttribute("data-autosave") && save.length)
        return [`autosaves but shows "${save[0].textContent.trim()}": ${name}`];
      if (
        !f.hasAttribute("data-autosave") &&
        f.querySelector("input:not([type=hidden]),select,textarea") &&
        !f.querySelector("button[type=submit],button:not([type])")
      )
        return [`needs a submit but has no button: ${name}`];
      return [];
    }),
  );
}

export async function openDetails(page, summaryText) {
  const summary = page.locator("main summary").filter({ hasText: summaryText }).first();
  await summary.scrollIntoViewIfNeeded();
  const details = summary.locator("xpath=..");
  if ((await details.getAttribute("open")) === null) await summary.click();
  await expect(details).toHaveAttribute("open", "");
  return details;
}

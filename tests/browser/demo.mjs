// Opens the built demo in a real browser: every page at phone and desktop width, then four kinds of save.
// Needs `DEMO=1 npm run build` first. DEMO_URL checks a server that is already running instead.
import { spawn } from "node:child_process";
import { chromium } from "@playwright/test";

const port = 3210;
const base = process.env.DEMO_URL ?? `http://127.0.0.1:${port}`;
const pages = [
  "/",
  "/?view=uncategorized",
  "/spending",
  "/spending?basis=gross",
  `/spending?month=${new Date().getFullYear() - 1}`,
  "/points",
  "/cards",
  "/more",
  "/accounts",
  "/net-worth",
  "/investments",
  "/subscriptions",
  "/benefits",
  "/credits",
  "/wallet",
  "/trips",
  "/people",
  "/inquiries",
  "/archive",
  "/add",
];
const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

const server = process.env.DEMO_URL
  ? null
  : spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], {
      env: { ...process.env, DEMO: "1" },
      stdio: ["ignore", "ignore", "inherit"],
    });
const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
try {
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/login`, { redirect: "manual" }).catch(() => null)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const visitAll = async (width) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    let where = "";
    page.on("console", (m) => check(m.type() !== "error", `${where}: console error: ${m.text()}`));
    page.on("pageerror", (e) => check(false, `${where}: ${e.message}`));
    page.on("response", (r) => check(r.status() < 400, `${where}: ${r.status()} ${r.url()}`));
    const visit = async (path) => {
      where = `${width}px ${path}`;
      await page.goto(base + path);
      await page.waitForLoadState("networkidle");
      const text = await page.locator("main").innerText();
      check(text.includes("This is a demo with made-up data."), `${where}: no demo banner`);
      check(
        !/went wrong|could not load|couldn.t load|nothing here|no .* yet/i.test(text),
        `${where}: empty or failed page`,
      );
      check(
        !/sync now|sign out|calendar feed/i.test(text),
        `${where}: shows a control the demo hides`,
      );
      const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      check(extra <= 0, `${where}: scrolls sideways by ${extra}px`);
      const below = await page.evaluate(
        () =>
          document.documentElement.scrollHeight -
          Math.max(innerHeight, document.querySelector("main").getBoundingClientRect().bottom),
      );
      check(below < 200, `${where}: ${below}px of empty space below the page`);
    };
    const linked = new Set();
    for (const path of pages) {
      await visit(path);
      const links = await page
        .locator("main a[href]")
        .evaluateAll((all) => all.map((a) => a.getAttribute("href")));
      // Every trip and person, and a few transactions from each list.
      const details = links.filter((href) => /^\/(trips|people|t)\/[0-9a-f-]+$/.test(href));
      for (const href of [
        ...details.filter((h) => !h.startsWith("/t/")),
        ...details.filter((h) => h.startsWith("/t/")).slice(0, 4),
      ])
        linked.add(href);
    }
    for (const path of linked) await visit(path);
    check(linked.size >= 10, `${width}px: found only ${linked.size} detail pages`);
    console.log(`${width}px: ${pages.length + linked.size} pages`);
    await context.close();
  };
  await Promise.all([visitAll(390), visitAll(1440)]);

  // Writes. Each must end with the read-only message on screen.
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 } })
  ).newPage();
  const refused = async (what, act) => {
    await act();
    const shown = await page
      .getByText("This demo is read-only.")
      .first()
      .waitFor({ timeout: 8000 })
      .then(
        () => true,
        () => false,
      );
    check(shown, `${what}: no read-only message`);
    if (shown) console.log(`${what}: refused with the message`);
  };
  const open = async (path) => {
    await page.goto(base + path);
    await page.waitForLoadState("networkidle");
  };

  await refused("form save", async () => {
    await open("/people");
    await page.getByText("+ Add IOU").click();
    await page.getByLabel("Person").fill("Sam");
    await page.getByLabel("Amount").fill("12");
    await page.getByRole("button", { name: "Add IOU", exact: true }).click();
  });
  await refused("inline edit", async () => {
    await open("/");
    await page
      .locator("main details", { hasText: "Trader Joe" })
      .first()
      .locator("summary")
      .first()
      .click();
    await page
      .getByRole("button", { name: /^(Edit|Set) note for/ })
      .first()
      .click();
    const note = page.getByRole("textbox", { name: /^Note for/ }).first();
    await note.fill("Changed");
    await note.press("Enter");
  });
  await refused("split save", async () => {
    await open("/?q=costco");
    await page.goto(
      base + (await page.locator('main a[href^="/t/"]').first().getAttribute("href")),
    );
    await page.getByText("Edit transaction", { exact: true }).click();
    await page.getByRole("button", { name: /^(Split categories|Edit split)$/ }).click();
    const split = page.getByRole("form", { name: "Category splits" });
    await split.getByLabel("Category 1").fill("Food & Dining:Groceries");
    await split.getByLabel("Category 2").fill("Home:Household");
    await split.getByLabel("Amount 2").fill("20");
    await split.getByLabel("Amount 1").fill("");
    await split
      .getByRole("button", { name: /^Fill remaining/ })
      .click()
      .catch(() => {});
    await split.getByRole("button", { name: "Save split" }).click();
  });
  await refused("bulk edit", async () => {
    await open("/");
    await page
      .getByRole("checkbox", { name: /^Select / })
      .nth(2)
      .check({ force: true });
    await page
      .getByRole("checkbox", { name: /^Select / })
      .nth(4)
      .check({ force: true });
    await page.getByRole("button", { name: "Category", exact: true }).click();
    await page.getByRole("combobox").last().fill("Shopping:General");
    await page.getByRole("button", { name: "Apply" }).click();
  });

  for (const path of ["/login", "/auth/callback", "/oauth/consent"]) {
    const response = await fetch(base + path, { redirect: "manual" });
    check(
      response.status === 307 && new URL(response.headers.get("location"), base).pathname === "/",
      `${path}: does not redirect to /`,
    );
  }
  for (const path of [
    "/api/sync",
    "/api/mcp",
    "/api/calendar/x.ics",
    "/.well-known/oauth-protected-resource",
  ]) {
    check((await fetch(base + path)).status === 404, `${path}: not a 404`);
  }
  check((await fetch(`${base}/api/sync/status`)).status === 200, "/api/sync/status: not a 200");
  check((await fetch(`${base}/api/export`)).status === 200, "/api/export: not a 200");
} finally {
  await browser.close();
  server?.kill();
}
for (const failure of [...new Set(failures)]) console.error(`FAIL ${failure}`);
console.log(failures.length ? `${failures.length} failed` : "Demo checks passed");
process.exit(failures.length ? 1 : 0);

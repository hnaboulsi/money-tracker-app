import { test, expect, go, id, noSideScroll } from "./fixtures.mjs";

test("accent changes immediately, persists, adapts to dark mode and follows cards only on Auto", async ({
  page,
}) => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !["127.0.0.1", "localhost"].includes(new URL(url).hostname))
    throw Error("Local fixtures only");
  const sql = (await import("postgres")).default(url, { max: 1 });
  try {
    await sql`update cards set color='#007b78' where id=${id(40)}`;
  } finally {
    await sql.end();
  }
  await page.emulateMedia({ colorScheme: "light" });
  await go(page, "/more");
  const picker = page.getByRole("group", { name: "Accent color" });
  const color = () =>
    page
      .locator("nav[aria-label=Main]:visible a[aria-current=page]")
      .evaluate((a) => getComputedStyle(a).color);
  const blue = await color();
  await picker.getByRole("button", { name: "Violet" }).click();
  const violet = await color();
  expect(violet).not.toBe(blue);
  await page.reload({ waitUntil: "networkidle" });
  expect(await color()).toBe(violet);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(color).not.toBe(violet);
  await picker.getByLabel("Custom accent color").fill("#ffeeaa");
  await expect(page.getByText("#FFEEAA")).toBeVisible();
  await noSideScroll(page);
  await page.emulateMedia({ colorScheme: "light" });
  await picker.getByRole("button", { name: "Teal" }).click();
  const teal = await color();
  await picker.getByRole("button", { name: "Auto" }).click();
  await go(page, "/spending?account=" + id(2));
  await expect.poll(color).toBe(teal);
  await expect(page.locator(".pace-plot polyline").last()).toHaveCSS("stroke", teal);
  await go(page, "/?account=" + id(2));
  await expect.poll(color).toBe(teal);
  await go(page, "/");
  await expect.poll(color).toBe(blue);
});

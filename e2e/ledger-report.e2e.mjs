import { test, expect, go, id, noSideScroll } from "./fixtures.mjs";

test("spending compares complete months, supports touch and keys, and keeps the median visible", async ({
  page,
}) => {
  await go(page, "/spending?month=2026-11");
  const plot = page.getByRole("slider", { name: "Cumulative spending by day" });
  await expect(plot).toHaveAttribute("aria-valuetext", /Nov 30, 2026.*Oct 31, 2026/);
  await plot.press("Home");
  await expect(plot).toHaveAttribute("aria-valuenow", "1");
  await plot.press("ArrowRight");
  await expect(plot).toHaveAttribute("aria-valuenow", "2");
  if (page.viewportSize().width < 700) await plot.tap();
  else await plot.click();
  await expect(plot).toHaveAttribute("aria-valuenow", "16");
  await expect(page.getByText(/Monthly median/)).toBeVisible();
  await noSideScroll(page);
});

test("purchase shows the share before editing and opens the matching balance", async ({ page }) => {
  await go(page, "/t/" + id(10));
  await expect(page.getByText("Cost so far", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("Edit transaction", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Date", { exact: true }).first()).toBeHidden();
  await page.getByRole("link", { name: "Match repayment from Test Maya" }).click();
  await expect(page).toHaveURL(new RegExp("people/" + id(20) + "[?]purchase=" + id(10)));
  await expect(page.getByRole("checkbox", { name: "Include Shared groceries" })).toBeChecked();
  await expect(page.getByRole("button", { name: "Cash or unsynced account" })).toBeVisible();
  await noSideScroll(page);
});

test("date stays within its label and matches the amount height", async ({ page }) => {
  await go(page, "/t/" + id(10));
  await page.getByText("Edit transaction", { exact: true }).click();
  const date = page.locator("form[data-autosave] input[name=date]").first();
  expect(
    await date.evaluate(
      (d) =>
        d.offsetWidth <= d.parentElement.offsetWidth &&
        d.offsetHeight === d.form.elements.amount.offsetHeight,
    ),
  ).toBe(true);
  await noSideScroll(page);
});

test("a partial deposit only reduces the chosen purchase, even with another open share", async ({
  page,
}, info) => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw Error("Disposable local database required");
  const sql = (await import("postgres")).default(url, { max: 1 });
  const n = info.project.name === "390" ? 9200 : 9100;
  const person = "Priya" + n;
  try {
    await sql`insert into people(id,name) values(${id(n)},${person})`;
    const date = new Date().toISOString().slice(0, 10);
    await sql`insert into transactions ${sql(
      ["First meal", "Second meal", person + " repayment"].map((memo, i) => ({
        id: id(n + 1 + i),
        account_id: id(1),
        memo,
        date,
        amount_cents: [-6000, -8000, 1500][i],
        category: "Food",
      })),
    )}`;
    await sql`insert into ious ${sql(
      ["First meal", "Second meal"].map((memo, i) => ({
        person_id: id(n),
        transaction_id: id(n + 1 + i),
        memo,
        date,
        amount_cents: [3000, 4000][i],
      })),
    )}`;
    await go(page, "/t/" + id(n + 2));
    await page.getByRole("link", { name: "Match repayment from " + person }).click();
    const first = page.getByRole("checkbox", { name: "Include First meal" });
    await expect(first).not.toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Include Second meal" })).toBeChecked();
    await page.getByRole("button", { name: new RegExp(person + " repayment") }).click();
    await page.getByRole("button", { name: "Record payment ($15.00)" }).click();
    await expect(page.locator("main")).toContainText("Partly paid");
    await go(page, "/t/" + id(n + 2));
    await expect(page.getByText(person + " owes you $25.00 · Partly paid")).toBeVisible();
    await expect(page.getByText("Cost so far $65.00", { exact: true })).toBeVisible();
    expect(
      await sql`select transaction_id,amount_cents::int as amount_cents from ious where payment_id=${id(n + 3)}`,
    ).toMatchObject([{ transaction_id: id(n + 2), amount_cents: -1500 }]);
    await go(page, "/people/" + id(n) + "?purchase=" + id(n + 9));
    await expect(first).not.toBeChecked();
    await expect(page.getByRole("button", { name: /Record payment/ })).toBeDisabled();
  } finally {
    await sql.end();
  }
});

test("netted purchases stay in history and can't inflate the next payment", async ({
  page,
}, info) => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw Error("Local only");
  const sql = (await import("postgres")).default(url, { max: 1 });
  const n = info.project.name === "390" ? 9400 : 9300;
  const dates = ["2026-05-01", "2026-06-01", "2026-08-01", "2026-09-01"];
  try {
    await sql`insert into people(id,name) values(${id(n)},${"Local " + n})`;
    await sql`insert into transactions ${sql(
      dates.map((date, i) => ({
        id: id(n + i + 1),
        date,
        memo: "Charge " + i,
        account_id: id(1),
        amount_cents: -2400,
        category: "Food",
      })),
    )}`;
    await sql`insert into ious ${sql(
      dates.map((date, i) => ({
        transaction_id: id(n + i + 1),
        date,
        person_id: id(n),
        memo: "Share " + i,
        amount_cents: 1200,
      })),
    )}`;
    await sql`insert into ious(person_id,date,amount_cents,memo) values
      (${id(n)},'2026-07-01',-5100,'Opposite debt'),(${id(n)},'2026-07-02',2700,'Net payment')`;
    const history = () => sql`select * from ious where person_id=${id(n)} order by id`;
    const initial = await history();
    await go(page, "/people/" + id(n));
    await expect(page.getByRole("checkbox", { name: /Include Share/ })).toHaveCount(2);
    await expect(page.getByRole("checkbox", { name: "Include Share 2" })).toBeChecked();
    await expect(page.getByRole("button", { name: "Record payment ($24.00)" })).toBeDisabled();
    await page.getByRole("button", { name: "Cash or unsynced account" }).click();
    const amount = page.locator('form:has(input[name="source"]) input[name="amount"]');
    await amount.fill("24.01");
    await expect(page.getByRole("button", { name: /Record payment/ })).toBeDisabled();
    await amount.fill("6");
    await expect(page.getByText(/18.00 would remain/)).toBeVisible();
    await noSideScroll(page);
    await go(page, "/t/" + id(n + 1));
    await expect(page.getByText(/Offset in balance/)).toBeVisible();
    expect(await history()).toEqual(initial);
  } finally {
    await sql.end();
  }
});

test("chart selections persist and explain the movement", async ({ page }) => {
  await go(page, "/spending?month=2026-11");
  const plot = page.getByRole("slider");
  await plot.press("Home");
  for (let i = 0; i < 3; i++) await plot.press("ArrowRight");
  const detail = page.getByRole("region", { name: "Daily spending detail" });
  await expect(detail.getByRole("link").first()).toHaveAttribute("href", "/t/" + id(301));
  await detail.getByRole("button", { name: "Reset" }).click();
  await expect(detail).toBeHidden();
  // a tap on the empty day before a jump picks the jump
  const box = await plot.boundingBox(),
    position = { x: (box.width * 2) / 29, y: box.height / 2 };
  if (page.viewportSize().width < 700) await plot.tap({ position });
  else await plot.click({ position });
  await expect(plot).toHaveAttribute("aria-valuenow", "4");
  await detail.getByRole("button", { name: "Reset" }).click();
  await page
    .getByRole("link", { name: /Explore .* changes/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog");
  for (let i = 0; i < 2; i++) {
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(page).not.toHaveURL(/category=/);
    if (!i)
      await page
        .getByRole("link", { name: /Explore .* changes/ })
        .first()
        .click();
  }
});

test("a point in a year explains its month, with the same total as that month's page", async ({
  page,
}) => {
  await go(page, "/spending?month=2026");
  const plot = page.getByRole("slider"),
    detail = page.getByRole("region", { name: "Monthly spending detail" });
  const box = await plot.boundingBox(),
    position = { x: (box.width * 318) / 364, y: box.height / 2 };
  if (page.viewportSize().width < 700) await plot.tap({ position });
  else await plot.click({ position });
  await expect(detail).toContainText("Spent in November");
  await expect(detail).toContainText("than November 2025");
  await expect(page.getByRole("heading", { name: "What changed" })).toBeHidden();
  await noSideScroll(page);
  await plot.press("ArrowLeft");
  await expect(detail).toContainText("Spent in October");
  await plot.press("ArrowRight");
  const total = await detail.locator(".sp-month-total").innerText();
  await detail.getByRole("link", { name: "Open November" }).click();
  await expect(page.getByText("Spent in November", { exact: true })).toBeVisible();
  await expect(page.locator(".sp-hero .ui-hero-value")).toHaveAttribute("aria-label", total);
});

test("a point on Net worth shows which accounts changed", async ({ page }) => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw Error("Local only");
  const sql = (await import("postgres")).default(url, { max: 1 });
  try {
    await sql`insert into investment_snapshots(account_id,date,value_cents,fetched_at)
    select ${id(3)}, current_date - n, 10000 + 500 * (5 - n), now() from generate_series(2,5) n on conflict do nothing`;
    await go(page, "/net-worth?range=1M");
    const points = page.getByRole("button", { name: /Show balances on/ });
    if (page.viewportSize().width < 700) await points.last().tap();
    else await points.last().click();
    await expect(page.locator("#day-balances")).toContainText("since");
    await points.last().press("ArrowLeft");
    await expect(points.nth((await points.count()) - 2)).toHaveAttribute("aria-pressed", "true");
    await noSideScroll(page);
  } finally {
    await sql`delete from investment_snapshots where account_id=${id(3)} and date between current_date - 5 and current_date - 2`;
    await sql.end();
  }
});

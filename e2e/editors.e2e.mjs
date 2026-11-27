import { test, expect, id, go, shot, noSideScroll } from "./fixtures.mjs";

// Each editor: it opens, Save (or autosave) keeps the change after a reload, and Cancel (where offered) discards it.
// Inline ledger fields and the transaction editor autosave; dialog forms and IOUs need their submit button.
const tag = (info) => `${info.project.name}-${Date.now().toString(36)}`;
const row = (page, memo) =>
  page
    .locator("main details")
    .filter({ has: page.getByText(memo, { exact: true }) })
    .first();

async function unlabeled(scope) {
  return scope.evaluate((root) =>
    [...root.querySelectorAll("input:not([type=hidden]):not([type=radio]),select,textarea")]
      .filter(
        (el) =>
          el.getClientRects().length &&
          !el.labels?.length &&
          !el.getAttribute("aria-label") &&
          !el.getAttribute("aria-labelledby") &&
          !el.getAttribute("placeholder"),
      )
      .map((el) => el.name || el.type),
  );
}

// Reloading right after an edit can cancel the save, so wait for the server to answer first.
async function untilSaved(page, edit) {
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && !r.url().includes("/api/"),
  );
  await edit();
  await saved;
}

test("ledger inline category: Enter saves and survives reload, Escape cancels", async ({
  page,
}) => {
  const edit = () => page.getByRole("button", { name: /^(Edit|Set) category for Test Market$/ });
  const input = () => page.getByRole("combobox", { name: "Category for Test Market" });
  const open = async () => {
    const r = row(page, "Test Market");
    if ((await r.getAttribute("open")) === null) await r.locator("summary").click();
    await edit().click();
  };
  await go(page, "/");
  await open();
  await shot(page, "open-inline-category");
  await untilSaved(page, async () => {
    await input().fill("Travel");
    await input().press("Enter");
  });
  await expect(edit()).toContainText("Travel");
  await page.reload();
  await open();
  await input().fill("Shopping");
  await page.keyboard.press("Escape");
  await expect(edit()).toContainText("Travel");
  await page.reload();
  await open();
  await expect(input()).toHaveValue("Travel");
  await input().fill("Food");
  await input().press("Enter");
  await expect(edit()).toContainText("Food");
});

test("ledger inline note: autosaves while typing and survives reload, Escape cancels", async ({
  page,
}, info) => {
  const note = `e2e note ${tag(info)}`;
  await go(page, "/");
  const market = row(page, "Test Market");
  if (!(await market.getAttribute("open"))) await market.locator("summary").click();
  await page.getByRole("button", { name: /^(Edit|Set) note for Test Market$/ }).click();
  const input = page.getByRole("textbox", { name: "Note for Test Market" });
  await untilSaved(page, async () => {
    await input.fill(note);
    await input.press("Enter");
  });
  await page.reload();
  await expect(page.locator("main")).toContainText(note);
  if (!(await row(page, "Test Market").getAttribute("open")))
    await row(page, "Test Market").locator("summary").click();
  await page.getByRole("button", { name: /^(Edit|Set) note for Test Market$/ }).click();
  await page.getByRole("textbox", { name: "Note for Test Market" }).fill("should not save");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator("main")).toContainText(note);
  await expect(page.locator("main")).not.toContainText("should not save");
});

test("transaction editor autosaves notes, amount, date and account, and keeps them after reload", async ({
  page,
}, info) => {
  const note = `e2e editor ${tag(info)}`;
  await go(page, `/t/${id(16)}`);
  await page.getByText("Edit transaction", { exact: true }).click();
  const form = page.locator("main form[data-autosave]").first();
  await expect(
    form.getByRole("button", { name: /^save/i }),
    "autosave form shows no Save button",
  ).toHaveCount(0);
  await form.getByLabel("Notes").fill(note);
  await form.getByLabel("Amount").fill("-26.50");
  await form.getByLabel("Date").fill("2026-11-07");
  await form.getByLabel("Account").selectOption({ label: "Test Credit" });
  await expect(form.getByText("Saved")).toBeVisible();
  await page.reload();
  await page.getByText("Edit transaction", { exact: true }).click();
  await expect(form.getByLabel("Notes")).toHaveValue(note);
  await expect(form.getByLabel("Amount")).toHaveValue("-26.50");
  await expect(form.getByLabel("Date")).toHaveValue("2026-11-07");
  await expect(form.getByLabel("Account")).toHaveValue(id(2));
  await expect(page.locator("main")).toContainText("−$26.50");
  await form.getByLabel("Amount").fill("-25.00");
  await form.getByLabel("Date").fill("2026-11-06");
  await form.getByLabel("Account").selectOption({ label: "Test Checking" });
  await expect(form.getByText("Saved")).toBeVisible();
});

test("transaction editor has a way to cancel an edit before it saves", async ({ page }) => {
  await go(page, `/t/${id(16)}`);
  await page.getByText("Edit transaction", { exact: true }).click();
  const form = page.locator("main form[data-autosave]").first();
  await form.getByLabel("Notes").fill("typed by mistake");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByText("Edit transaction", { exact: true }).click();
  const kept = await form.getByLabel("Notes").inputValue();
  await form.getByLabel("Notes").fill("");
  await form.getByLabel("Notes").blur();
  await expect(form.getByText("Saved")).toBeVisible();
  expect(kept, "Escape (or any cancel) discards an unsaved edit").not.toBe("typed by mistake");
});

test("split editor: Cancel discards, Save split keeps two categories after reload, Remove split restores one", async ({
  page,
}) => {
  await go(page, `/t/${id(14)}`);
  await page.getByText("Edit transaction", { exact: true }).click();
  await page.getByRole("button", { name: "Split categories", exact: true }).click();
  const split = page.getByRole("form", { name: "Category splits" });
  await expect(split).toBeVisible();
  await shot(page, "open-split-editor");
  await noSideScroll(page);
  await split.getByRole("button", { name: "Cancel" }).click();
  await expect(split).toHaveCount(0);
  await page.getByRole("button", { name: "Split categories", exact: true }).click();
  await split.getByLabel("Category 1").fill("Subscriptions");
  await split.getByLabel("Category 2").fill("Gifts");
  await split.getByLabel("Amount 2").fill("5.99");
  await split.getByRole("button", { name: "Save split" }).click();
  await expect(split).toHaveCount(0);
  await page.reload();
  await page.getByText("Edit transaction", { exact: true }).click();
  await expect(page.locator("main")).toContainText("Split across 2 categories");
  await expect(page.getByLabel("Category allocations")).toContainText("$5.99");
  await page.getByRole("button", { name: "Edit split" }).click();
  await untilSaved(page, () => split.getByRole("button", { name: "Remove split" }).click());
  await page.reload();
  await page.getByText("Edit transaction", { exact: true }).click();
  await expect(page.locator("main")).not.toContainText("Split across");
});

test("Add transaction: Save adds it to the ledger, leaving without saving adds nothing", async ({
  page,
}, info) => {
  const memo = `E2E Added ${tag(info)}`;
  await go(page, "/add");
  expect(await unlabeled(page.locator("main")), "every field has a label").toEqual([]);
  await page.getByPlaceholder("Memo").fill(`${memo} draft`);
  await page
    .getByRole("link", { name: /Transactions/ })
    .first()
    .click();
  await go(page, `/?q=${encodeURIComponent(memo)}`);
  await expect(page.locator("main")).toContainText("No transactions matching");
  await go(page, "/add");
  await page.getByPlaceholder("Memo").fill(memo);
  await page.getByPlaceholder("0.00").fill("12.34");
  await untilSaved(page, () => page.getByRole("button", { name: "Save", exact: true }).click());
  await go(page, `/?q=${encodeURIComponent(memo)}`);
  await expect(page.locator("main")).toContainText(memo);
  await expect(page.locator("main")).toContainText("$12.34");
});

test("People: Add IOU appears and survives reload", async ({ page }, info) => {
  const memo = `e2e iou ${tag(info)}`;
  await go(page, "/people");
  await page.getByRole("button", { name: "+ Add IOU" }).click();
  await page.getByLabel("Person").fill("Test Theo");
  await page.getByLabel("Amount").fill("7.00");
  await page.getByLabel("Memo").fill(memo);
  await page.getByRole("button", { name: "Add IOU", exact: true }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await go(page, `/people/${id(21)}`);
  await expect(page.locator("main")).toContainText(memo);
});

test("Person: record a cash payment, it shows in activity and the balance after reload", async ({
  page,
}) => {
  await go(page, `/people/${id(20)}`);
  const before = await page.locator("main").innerText();
  await page.getByRole("button", { name: "Cash or unsynced account" }).click();
  await shot(page, "open-record-payment");
  await page.getByRole("textbox", { name: "Amount" }).first().fill("1.00");
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().includes("/people/"),
  );
  await page.getByRole("button", { name: /^Record payment/ }).click();
  await (await saved).finished();
  await page.reload();
  const after = await page.locator("main").innerText();
  expect(after, "a payment changes the person page").not.toBe(before);
  await expect(page.locator("main")).toContainText("$1.00");
});

const dialogs = [
  {
    path: "/cards",
    open: "+ Add card",
    fill: { name: "E2E Card {t}", annual_fee: "0" },
    submit: "Add card",
    expect: "E2E Card {t}",
  },
  {
    path: "/cards",
    open: "+ Add statement",
    select: { account_id: "Test Credit" },
    fill: { closes_on: "{d}", due_on: "{due}", balance: "12.34" },
    submit: "Add statement",
    expect: "$12.34",
  },
  {
    path: "/wallet",
    open: "+ Add credit",
    fill: { issuer: "E2E Issuer {t}", name: "E2E Credit", amount: "20" },
    submit: "Add",
    expect: "E2E Issuer {t}",
  },
  {
    path: "/wallet",
    open: "+ Add benefit",
    fill: { name: "E2E Benefit {t}", amount: "5" },
    submit: "Add",
    expect: "E2E Benefit {t}",
  },
  {
    path: "/subscriptions",
    open: "+ Add subscription",
    fill: { name: "E2E Sub {t}", amount: "3.00", match: "e2e sub {t}" },
    submit: "Add subscription",
    expect: "E2E Sub {t}",
  },
  {
    path: "/trips",
    open: "+ New trip",
    fill: {
      name: "E2E Trip {t}",
      destination: "E2E Town {t}",
      starts_on: "2027-03-01",
      ends_on: "2027-03-03",
    },
    submit: "Add trip",
    expect: "E2E Town {t}",
  },
  {
    path: "/points",
    open: "+ Add program",
    fill: { name: "E2E Points {t}", balance: "1234" },
    submit: "Add program",
    expect: "E2E Points {t}",
  },
  {
    path: "/points",
    open: "+ Add flight",
    fill: { date: "2027-02-01", route: "MIA–ORD", airlines: "E2E Air {t}" },
    submit: "Add flight",
    expect: "E2E Air {t}",
  },
  {
    path: "/investments",
    open: "+ Add holding",
    fill: { symbol: "E2E{u}", shares: "1", cost_basis: "10", market_value: "11" },
    submit: "Add holding",
    expect: "E2E{u}",
    check: `/investments?account=${id(3)}`,
  },
];
for (const d of dialogs)
  test(`${d.path} "${d.open}": Save adds it and it survives reload; fields are labelled`, async ({
    page,
  }, info) => {
    const t = tag(info),
      u = t
        .replace(/[^a-z0-9]/gi, "")
        .slice(-5)
        .toUpperCase();
    const day = new Date(
      Date.UTC(2016, 0, 1) +
        ((((Date.now() / 1000) | 0) % 1500) + (info.project.name === "390" ? 0 : 1500)) * 864e5,
    )
      .toISOString()
      .slice(0, 10);
    const sub = (s) =>
      s
        .replaceAll("{t}", t)
        .replaceAll("{u}", u)
        .replaceAll("{d}", day)
        .replaceAll("{due}", new Date(Date.parse(day) + 25 * 864e5).toISOString().slice(0, 10));
    await go(page, d.path);
    await page.getByRole("button", { name: d.open, exact: true }).click();
    const dialog = page.locator("dialog[open]");
    expect(await unlabeled(dialog), "every field in the dialog has a label").toEqual([]);
    for (const [name, value] of Object.entries(d.select ?? {}))
      await dialog.locator(`[name=${name}]`).selectOption({ label: value });
    for (const [name, value] of Object.entries(d.fill))
      await dialog.locator(`[name=${name}]`).fill(sub(value));
    await dialog.getByRole("button", { name: d.submit, exact: true }).click();
    await expect
      .soft(page.locator("dialog[open]"), "the dialog closes after saving")
      .toHaveCount(0, { timeout: 5000 });
    await shot(page, `saved-${d.path}-${d.open}`);
    if (d.check) await go(page, d.check);
    else await page.reload();
    await expect(page.locator("main")).toContainText(sub(d.expect));
  });

test("card Edit panel autosaves notes and keeps them after reload", async ({ page }, info) => {
  const memo = `e2e card note ${tag(info)}`;
  await go(page, "/cards");
  await page.locator("summary").filter({ hasText: "Test Rewards Card" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const form = page.locator("main form[data-autosave]").first();
  expect(await unlabeled(form), "every card field has a label").toEqual([]);
  await form.getByLabel("History and notes").fill(memo);
  await form.getByLabel("History and notes").blur();
  await expect(form.getByText("Saved")).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await page.locator("summary").filter({ hasText: "Test Rewards Card" }).click();
  await expect(page.locator("main")).toContainText(memo);
});

test("More settings toggles save and survive reload", async ({ page }) => {
  await go(page, "/more");
  for (const name of [
    "Count refunds in the purchase’s month",
    "Show completed refunds and reimbursements",
  ]) {
    const box = page.getByLabel(name);
    const toggle = page.locator("label").filter({ hasText: name });
    const before = await box.isChecked();
    await untilSaved(page, () => toggle.click());
    await expect(box).toBeChecked({ checked: !before });
    await page.reload();
    await expect(page.getByLabel(name)).toBeChecked({ checked: !before });
    await untilSaved(page, () => toggle.click());
    await page.reload();
    await expect(page.getByLabel(name)).toBeChecked({ checked: before });
  }
});

test("Credit inquiries: add, edit with Save changes, remove", async ({ page }, info) => {
  const memo = `e2e inquiry ${tag(info)}`;
  await go(page, "/inquiries");
  const add = page
    .locator("main form")
    .filter({ has: page.getByRole("button", { name: "Add inquiry", exact: true }) });
  await page.getByRole("button", { name: "+ Add inquiry" }).click();
  await add.getByLabel("Card", { exact: true }).fill(`E2E Bank ${tag(info)}`);
  await add.getByLabel("Memo", { exact: true }).fill(memo);
  await add.getByRole("button", { name: "Add inquiry", exact: true }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.reload();
  const item = page.locator("main details").filter({ hasText: memo });
  await expect(item).toHaveCount(1);
  await item.locator("summary").click();
  await item.locator("input[name=memo]").fill(`${memo} edited`);
  await untilSaved(page, () => item.getByRole("button", { name: "Save changes" }).click());
  await page.reload();
  const edited = page.locator("main details").filter({ hasText: `${memo} edited` });
  await expect(edited).toHaveCount(1);
  await edited.locator("summary").click();
  await untilSaved(page, () => edited.getByRole("button", { name: "Remove inquiry" }).click());
  await page.reload();
  await expect(page.locator("main")).not.toContainText(memo);
});

test("Credit inquiries: a second same-day inquiry from the same lender is saved or explained, not silently dropped", async ({
  page,
}, info) => {
  const lender = `E2E Twice ${tag(info)}`;
  await go(page, "/inquiries");
  const add = page
    .locator("main form")
    .filter({ has: page.getByRole("button", { name: "Add inquiry", exact: true }) });
  for (const memo of ["first card", "second card"]) {
    await page.getByRole("button", { name: "+ Add inquiry" }).click();
    await add.getByLabel("Card", { exact: true }).fill(lender);
    await add.getByLabel("Memo", { exact: true }).fill(memo);
    await add.getByRole("button", { name: "Add inquiry", exact: true }).click();
    await expect
      .poll(async () => (await add.getByRole("alert").count()) > 0 || (await add.count()) === 0)
      .toBe(true);
    await page.waitForLoadState("networkidle");
  }
  const told = await add.getByRole("alert").count();
  await page.reload();
  await page.waitForLoadState("networkidle");
  const rows = await page.locator("main details").filter({ hasText: lender }).count();
  expect(
    rows === 2 || told > 0,
    `both inquiries saved (${rows} shown) or a message explained why not`,
  ).toBe(true);
});

test("Accounts: search filters, a row opens its editor, rename saves and survives reload", async ({
  page,
}, info) => {
  const name = `Test Checking ${tag(info)}`;
  await go(page, "/accounts");
  await page.getByRole("searchbox", { name: "Search accounts" }).fill("Investments");
  await expect(page.locator("main").getByRole("button", { name: /Test Checking/ })).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Search accounts" }).fill("");
  await page
    .locator("main")
    .getByRole("button", { name: /^Test Checking/ })
    .first()
    .click();
  await shot(page, "open-account-editor");
  const form = page
    .locator("main form")
    .filter({ has: page.locator("input[name=name]") })
    .first();
  expect(await unlabeled(form), "every account field has a label").toEqual([]);
  await form.locator("input[name=name]").fill(name);
  await form.locator("input[name=name]").press("Enter");
  await expect(form.getByText("Saved")).toBeVisible();
  await page.reload();
  await expect(page.locator("main")).toContainText(name);
  await page
    .locator("main")
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .first()
    .click();
  await form.locator("input[name=name]").fill("Test Checking");
  await form.locator("input[name=name]").press("Enter");
  await page.waitForLoadState("networkidle");
});

test("Delete a transaction, find it in Archive, Restore brings it back", async ({ page }) => {
  await go(page, `/t/${id(18)}`);
  await page.locator("summary").filter({ hasText: "Delete" }).click();
  await page.getByRole("button", { name: /^Delete \(you can restore it from Archive\)/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/t/"));
  await go(page, "/archive");
  await expect(page.locator("main")).toContainText("Test Disposable");
  await untilSaved(page, () =>
    page
      .locator("main")
      .locator("li, div")
      .filter({ hasText: "Test Disposable" })
      .getByRole("button", { name: "Restore" })
      .first()
      .click(),
  );
  await page.reload();
  await expect(page.locator("main")).not.toContainText("Test Disposable");
  await go(page, "/?q=Test%20Disposable");
  await expect(page.locator("main")).toContainText("Test Disposable");
});

test.describe("sync failure", () => {
  test.use({ allowedStatus: [400] });
  test("Sync now with the bank unavailable shows why, the reason stays until dismissed", async ({
    page,
  }) => {
    await go(page, "/accounts");
    await page.getByRole("button", { name: "Sync now" }).click();
    const alert = page.getByRole("alert").filter({ hasText: /SIMPLEFIN|not set|unavailable/i });
    await expect(alert).toBeVisible();
    await page.waitForTimeout(4000);
    await expect(alert, "the failure reason is still on screen after 4s").toBeVisible();
    await alert.getByRole("button", { name: "Dismiss" }).click();
    await expect(alert).toHaveCount(0);
  });

  test("Sync now with the bank not configured answers 400, not a server error", async ({
    page,
  }) => {
    await go(page, "/accounts");
    const response = page.waitForResponse("**/api/sync");
    await page.getByRole("button", { name: "Sync now" }).click();
    expect((await response).status(), "a missing bank setting is not a server crash").toBe(400);
  });
});

test("money in that refunds a purchase is labelled Refund in the ledger", async ({ page }) => {
  await go(page, "/?q=Test%20Split%20Store%20refund");
  await expect(row(page, "Test Split Store refund")).toContainText("Refund");
});

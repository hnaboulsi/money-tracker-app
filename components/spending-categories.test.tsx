// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
const nav = vi.hoisted(() => ({ search: "month=2026-10" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(nav.search) }));
vi.mock("@/components/auto-form", () => ({ AutoForm: () => null }));
vi.mock("@/components/transaction-rows", () => ({
  TransactionRows: ({ rows }: { rows: { memo: string }[] }) => (
    <ol data-rows="">
      {rows.map((r) => (
        <li key={r.memo}>{r.memo}</li>
      ))}
    </ol>
  ),
}));
import { SpendingCategories, type CategoryGroup } from "./spending-categories";
import { detailKey, type SpendingDetail } from "@/lib/spending-detail";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const groups: CategoryGroup[] = [
  {
    category: "Shopping",
    spent_cents: 9000,
    subs: [
      { category: "Shopping:Electronics & Software", spent_cents: 5000 },
      { category: "Shopping", spent_cents: 4000 },
    ],
  },
  { category: "Food", spent_cents: 3000, subs: [{ category: "Food", spent_cents: 3000 }] },
];
const row = (memo: string, category: string) => ({
  id: memo,
  entry_id: memo,
  date: "2026-10-01",
  memo,
  note: null,
  amount_cents: -100,
  category,
  accounts: { name: "Card" },
});
const shopping: SpendingDetail = {
  rows: [row("Laptop", "Shopping:Electronics & Software"), row("Socks", "Shopping")],
  moneyBack: [],
  paysBack: {},
  allocations: {},
};
const food: SpendingDetail = {
  rows: [row("Lunch", "Food")],
  moneyBack: [],
  paysBack: {},
  allocations: {},
};
let host: HTMLDivElement, root: Root, fetches: string[];
beforeEach(() => {
  nav.search = "month=2026-10";
  window.history.replaceState(null, "", "/spending?month=2026-10");
  // jsdom has no modal dialogs
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
  fetches = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      fetches.push(url);
      const group = new URL(url, "http://x").searchParams.get("group");
      return { ok: true, json: async () => (group === "Food" ? food : shopping) };
    }),
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const props: Parameters<typeof SpendingCategories>[0] = {
  groups,
  previous: [],
  colors: {},
  month: "2026-10",
  account: "",
  gross: false,
  periodLabel: "October 2026",
  previousLabel: "September",
  stamp: "a",
  initial: null,
};
const render = (over: Partial<typeof props> = {}) =>
  act(() => root.render(<SpendingCategories {...props} {...over} />));
const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
const link = (name: string) =>
  [...host.querySelectorAll("ul > li > a")].find((a) =>
    a.textContent!.includes(name),
  ) as HTMLAnchorElement;
const button = (name: string | RegExp) =>
  [...host.querySelectorAll("dialog button")].find((b) =>
    typeof name === "string"
      ? b.getAttribute("aria-label") === name || b.textContent === name
      : name.test(b.textContent!),
  ) as HTMLButtonElement;
const shown = () => [...host.querySelectorAll("[data-rows] li")].map((li) => li.textContent);
const click = (el: Element, init: MouseEventInit = {}) =>
  act(() => {
    el.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }),
    );
  });

it("opens a category in place, keeps the URL in step, and switches tabs without asking the server again", async () => {
  render();
  const push = vi.spyOn(window.history, "pushState"),
    replace = vi.spyOn(window.history, "replaceState");
  expect(link("Shopping").getAttribute("href")).toBe("/spending?month=2026-10&category=Shopping");
  click(link("Shopping"));
  expect(host.querySelector("dialog")!.open).toBe(true);
  expect(host.querySelector("#spending-detail-title")!.textContent).toBe("Shopping");
  expect(host.querySelector('[aria-label="Loading transactions"]')).not.toBeNull();
  expect(push).toHaveBeenLastCalledWith(null, "", "/spending?month=2026-10&category=Shopping");
  await flush();
  expect(shown()).toEqual(["Laptop", "Socks"]);
  click(button(/^Electronics & Software/));
  expect(shown()).toEqual(["Laptop"]);
  expect(replace).toHaveBeenLastCalledWith(
    null,
    "",
    "/spending?month=2026-10&category=Shopping%3AElectronics+%26+Software",
  );
  click(button(/^General/));
  expect(shown()).toEqual(["Socks"]);
  expect(button(/^General/).getAttribute("aria-pressed")).toBe("true");
  expect(button(/^All/).getAttribute("aria-pressed")).toBe("false");
  expect(window.location.search).toBe("?month=2026-10&category=Shopping&exact=1");
  expect(fetches).toHaveLength(1);
  // the next category replaces this one; Back still returns to the page
  click(button("Next category: Food"));
  await flush();
  expect(host.querySelector("#spending-detail-title")!.textContent).toBe("Food");
  expect(shown()).toEqual(["Lunch"]);
  expect(push).toHaveBeenCalledTimes(1);
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  click(button("Close"));
  expect(back).toHaveBeenCalledTimes(1);
  expect(host.querySelector("dialog")!.open).toBe(false);
});

it("Back closes the sheet and Forward reopens it", async () => {
  render();
  click(link("Food"));
  await flush();
  window.history.replaceState(null, "", "/spending?month=2026-10");
  act(() => {
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(host.querySelector("dialog")!.open).toBe(false);
  window.history.replaceState(null, "", "/spending?month=2026-10&category=Food");
  act(() => {
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(host.querySelector("dialog")!.open).toBe(true);
  expect(shown()).toEqual(["Lunch"]); // cached
  expect(fetches).toHaveLength(1);
  // opened from the URL, so closing replaces the URL instead of leaving the site
  const back = vi.spyOn(window.history, "back");
  click(button("Close"));
  expect(back).not.toHaveBeenCalled();
  expect(window.location.search).toBe("?month=2026-10");
});

it("uses the server's rows for a link that names a category, and leaves modified clicks to the browser", async () => {
  nav.search = "month=2026-10&category=Shopping%3AElectronics+%26+Software";
  render({ initial: { key: detailKey("2026-10", "", false, "Shopping"), detail: shopping } });
  await flush();
  expect(host.querySelector("dialog")!.open).toBe(true);
  expect(shown()).toEqual(["Laptop"]);
  expect(fetches).toHaveLength(0);
  click(button("Close"));
  const event = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
    metaKey: true,
  });
  act(() => {
    link("Food").dispatchEvent(event);
  });
  expect(event.defaultPrevented).toBe(false);
  expect(host.querySelector("dialog")!.open).toBe(false);
});

it("after an edit changes the period's entries, cached categories are refetched and the server's fresh rows replace the open one", async () => {
  render();
  click(link("Food"));
  await flush();
  click(button("Close"));
  click(link("Shopping"));
  await flush();
  expect(fetches).toHaveLength(2);
  const fresh: SpendingDetail = {
    ...shopping,
    rows: [row("Laptop (renamed)", "Shopping:Electronics & Software")],
  };
  render({
    stamp: "b",
    initial: { key: detailKey("2026-10", "", false, "Shopping"), detail: fresh },
  });
  await flush();
  expect(shown()).toEqual(["Laptop (renamed)"]);
  expect(fetches).toHaveLength(2);
  click(button("Next category: Food"));
  expect(shown()).toEqual(["Lunch"]); // stale rows show at once while they reload
  await flush();
  expect(fetches).toHaveLength(3);
});

it("shows a retry when rows fail to load", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })),
  );
  render();
  click(link("Food"));
  await flush();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("Couldn’t load");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => food })),
  );
  click(button("Try again"));
  await flush();
  expect(shown()).toEqual(["Lunch"]);
});

it("shows only six positive categories, hides zero values and separates net credits", () => {
  const many = Array.from({ length: 8 }, (_, i) => ({
    category: `Category ${i}`,
    spent_cents: 1000 - i * 10,
    subs: [],
  }));
  render({
    groups: [
      ...many,
      { category: "Zero category", spent_cents: 0, subs: [] },
      { category: "Refund category", spent_cents: -300, subs: [] },
    ],
  });
  expect(host.querySelectorAll(".sp-category-list .sp-category-row")).toHaveLength(6);
  expect(host.querySelector(".sp-category-list")!.textContent).not.toContain("Zero category");
  expect(host.querySelector(".sp-category-list")!.textContent).not.toContain("Refund category");
  expect(host.querySelector(".sp-credits")!.textContent).toContain("-$3.00");
  expect(host.querySelector("a.sp-credits")!.getAttribute("href")).toContain("credits=1");
  expect(host.querySelector("a.sp-credits")!.getAttribute("aria-haspopup")).toBe("dialog");
  const show = host.querySelector(".sp-show-all")!;
  click(show);
  expect(host.querySelectorAll(".sp-category-list .sp-category-row")).toHaveLength(8);
  expect(show.getAttribute("aria-expanded")).toBe("true");
});

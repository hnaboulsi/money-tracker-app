// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
const actions = vi.hoisted(() => ({
  quickEdit: vi.fn(),
  bulkTransactionAction: vi.fn(),
  linkPurchase: vi.fn(),
}));
vi.mock("@/app/actions", () => actions);
import { TransactionRows, type LedgerRow } from "./transaction-rows";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const row: LedgerRow = {
  id: "a2000000-0000-4000-8000-000000000001",
  date: "2026-10-01",
  memo: "Shop",
  amount_cents: -100,
  category: null,
  note: null,
  tags: ["flagged"],
  accounts: { name: "Bank" },
};
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.clearAllMocks();
  actions.quickEdit.mockResolvedValue(undefined);
  actions.bulkTransactionAction.mockResolvedValue(undefined);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const render = (rows = [row]) => act(() => root.render(<TransactionRows rows={rows} selectable />));
const click = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
const type = (el: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
it("the category editor saves without Done and keeps flags", async () => {
  const index = 0;
  render();
  expect(host.textContent).not.toContain("Done");
  click(host.querySelectorAll('button[aria-label="Set category for Shop"]')[index]);
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Category for Shop"]')!;
  type(input, "Food");
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
  });
  expect(Object.fromEntries(actions.quickEdit.mock.calls[0][0])).toEqual({
    id: row.id,
    category: "Food",
    _before: JSON.stringify({ id: row.id, category: "" }),
  });
  render([{ ...row, category: "Food" }]);
  expect(host.textContent).toContain("flagged");
  expect(host.querySelectorAll('button[aria-label="Edit category for Shop"]')).toHaveLength(1);
  // The server's refreshed filtered list removes the categorized row.
  render([]);
  expect(host.textContent).not.toContain("Shop");
});
it("bulk failure keeps selection; success clears it without a review action", async () => {
  render();
  click(host.querySelector('input[type="checkbox"]')!);
  click([...host.querySelectorAll("button")].find((b) => b.textContent === "Category")!);
  type(host.querySelector<HTMLInputElement>('input[name="category"]')!, "Food");
  actions.bulkTransactionAction.mockResolvedValueOnce({ error: "Save failed" });
  await act(async () => {
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(host.textContent).toContain("Save failed");
  expect(host.textContent).toContain("1 selected");
  expect(host.textContent).not.toContain("Done");
  await act(async () => {
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(actions.bulkTransactionAction).toHaveBeenLastCalledWith({
    ids: [row.id],
    action: "category",
    category: "Food",
  });
  expect(host.textContent).not.toContain("1 selected");
  expect(host.textContent).toContain("flagged");
});

it("spending cash and bank repayments show their allocated contribution without duplicate purchase editors", () => {
  render([
    { ...row, entry_id: "purchase", entry_kind: "transaction", amount_cents: -10000 },
    {
      ...row,
      entry_id: "cash",
      entry_kind: "cash_repayment",
      amount_cents: 2500,
      memo: "Cash repayment: Shop",
      refund_of: row.id,
    },
    {
      ...row,
      id: "bank",
      entry_id: "bank-allocation",
      entry_kind: "bank_repayment",
      amount_cents: 2500,
      memo: "Zelle",
      refund_of: row.id,
    },
  ]);
  expect(host.textContent).toContain("Cash repayment");
  expect(host.textContent).toContain("Repayment");
  expect(host.textContent).toContain("$100.00");
  expect(host.querySelectorAll('button[aria-label="Set category for Shop"]')).toHaveLength(1);
  expect(host.querySelectorAll('a[href="/t/' + row.id + '"]')).toHaveLength(3);
});

it("keeps a split charge as one ledger row, with editable notes and details for allocations", () => {
  const allocations = {
    [row.id]: [
      { category: "Food", amount_cents: 75, description: "Lunch" },
      { category: "Home", amount_cents: 25, description: "" },
    ],
  };
  act(() => root.render(<TransactionRows rows={[row]} allocations={allocations} selectable />));
  expect(host.textContent).toContain("Split · 2 categories");
  expect(host.textContent).toContain("Food · $0.75 · Lunch");
  expect(host.querySelectorAll("li[data-acc-item]")).toHaveLength(1);
  expect(host.querySelector('button[aria-label="Set category for Shop"]')).toBeNull();
  expect(host.querySelectorAll('button[aria-label*="note for Shop"]')).toHaveLength(1);
});

it("selects a split transaction once across category accounting rows without editing the whole amount", async () => {
  const rows = [
    {
      ...row,
      entry_id: "allocation-a",
      entry_kind: "transaction",
      allocation_id: "a",
      category: "Food",
      amount_cents: -75,
    },
    {
      ...row,
      entry_id: "allocation-b",
      entry_kind: "transaction",
      allocation_id: "b",
      category: "Home",
      amount_cents: -25,
    },
  ];
  render(rows);
  click(host.querySelector('input[type="checkbox"]')!);
  expect(host.textContent).toContain("1 selected");
  expect(host.textContent).toContain("One part of a split");
  expect(host.querySelector('button[aria-label="Edit category for Shop"]')).toBeNull();
});

it("warns that deleting a split slice deletes the whole bank transaction, with its full amount", () => {
  render([
    {
      ...row,
      entry_id: "allocation-a",
      entry_kind: "transaction",
      allocation_id: "a",
      category: "Food",
      amount_cents: -75,
      full_amount_cents: -10000,
    },
  ]);
  click(host.querySelector('input[type="checkbox"]')!);
  click([...host.querySelectorAll("button")].find((b) => b.textContent === "Delete")!);
  expect(host.textContent).toContain("whole bank transaction");
  expect(host.textContent).toContain("$100.00");
});

it("adds a split charge and a split refund together in the delete warning", () => {
  render([
    {
      ...row,
      entry_id: "allocation-a",
      entry_kind: "transaction",
      allocation_id: "a",
      category: "Food",
      amount_cents: -75,
      full_amount_cents: -10000,
    },
    {
      ...row,
      id: "c2000000-0000-4000-8000-000000000001",
      memo: "Refund",
      entry_id: "allocation-b",
      entry_kind: "transaction",
      allocation_id: "b",
      category: "Food",
      amount_cents: 30,
      full_amount_cents: 4000,
    },
  ]);
  host.querySelectorAll('input[type="checkbox"]').forEach((box) => click(box));
  click([...host.querySelectorAll("button")].find((b) => b.textContent === "Delete")!);
  expect(host.textContent).toContain("$140.00");
});

it("Select all leaves out gift-card use rows, which have no checkbox", () => {
  render([
    row,
    {
      ...row,
      id: "b2000000-0000-4000-8000-000000000001",
      entry_id: "wallet",
      entry_kind: "wallet_use",
      memo: "Gift card use",
      amount_cents: -500,
    },
  ]);
  click(host.querySelector('input[type="checkbox"]')!);
  expect(
    [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Select all"))!
      .textContent,
  ).toBe("Select all 1");
});

it("does not silently replace category allocations through the bulk category toolbar", async () => {
  act(() =>
    root.render(
      <TransactionRows
        rows={[row]}
        allocations={{
          [row.id]: [
            { category: "Food", amount_cents: 50, description: "" },
            { category: "Home", amount_cents: 50, description: "" },
          ],
        }}
        selectable
      />,
    ),
  );
  click(host.querySelector('input[type="checkbox"]')!);
  click([...host.querySelectorAll("button")].find((b) => b.textContent === "Category")!);
  type(host.querySelector<HTMLInputElement>('input[name="category"]')!, "Shopping");
  await act(async () =>
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(actions.bulkTransactionAction).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Edit or remove its splits in transaction details first");
  expect(host.textContent).toContain("1 selected");
});

it("a long list draws whole days up to the batch first and the rest as the end scrolls near, while Select all still covers every row", async () => {
  let seen: (entries: { isIntersecting: boolean }[]) => void = () => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: typeof seen) {
        seen = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
  const rows = Array.from({ length: 9 }, (_, i) => ({
    ...row,
    id: `a2000000-0000-4000-8000-00000000000${i}`,
    memo: `Shop ${i}`,
    date: `2026-10-0${9 - Math.floor(i / 3)}`,
  }));
  act(() => root.render(<TransactionRows rows={rows} selectable batch={4} />));
  // days of three: the batch of 4 ends inside the second day, which is drawn whole
  expect(host.querySelectorAll("li[data-acc-item]")).toHaveLength(6);
  expect(host.querySelectorAll("section h2")[1].textContent).toContain("$3.00");
  click(host.querySelector('input[type="checkbox"]')!);
  expect(
    [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Select all"))!
      .textContent,
  ).toBe("Select all 9");
  await act(async () => {
    seen([{ isIntersecting: true }]);
  });
  expect(host.querySelectorAll("li[data-acc-item]")).toHaveLength(9);
  // a different list (another tab) starts from the top again
  act(() => root.render(<TransactionRows rows={rows.slice(1)} selectable batch={4} />));
  expect(host.querySelectorAll("li[data-acc-item]")).toHaveLength(5);
  vi.unstubAllGlobals();
});

it("uses the real blank category, not the Spending display label, in the category editor", async () => {
  const index = 0;
  render([
    {
      ...row,
      entry_id: "entry",
      entry_kind: "transaction",
      category: "Uncategorized",
      source_category: null,
    },
  ]);
  click(host.querySelectorAll('button[aria-label="Set category for Shop"]')[index]);
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Category for Shop"]')!;
  type(input, "Home:Household Supplies");
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
  });
  const data = actions.quickEdit.mock.calls[0][0] as FormData;
  expect(data.get("category")).toBe("Home:Household Supplies");
  expect(JSON.parse(String(data.get("_before")))).toEqual({ id: row.id, category: "" });
});

// The row shows the ledger's one-tap "link as refund" suggestion.
it("offers the suggested purchase link for uncategorized money in and saves it with one tap", async () => {
  actions.linkPurchase.mockResolvedValue(undefined);
  const credit = {
    ...row,
    id: "a2000000-0000-4000-8000-000000000009",
    memo: "Store refund",
    amount_cents: 2500,
  };
  act(() =>
    root.render(
      <TransactionRows
        rows={[credit]}
        selectable
        links={{
          [credit.id]: {
            purchase_id: row.id,
            memo: "Store",
            date: "2026-09-20",
            amount_cents: -2500,
            kind: "refund",
          },
        }}
      />,
    ),
  );
  expect(host.textContent).toContain("Suggested: refund of Store");
  const button = host.querySelector<HTMLButtonElement>(
    'button[aria-label^="Link this as a refund to Store"]',
  )!;
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  const data = actions.linkPurchase.mock.calls[0][0] as FormData;
  expect([data.get("id"), data.get("purchase"), data.get("kind")]).toEqual([
    credit.id,
    row.id,
    "refund",
  ]);
  expect(host.textContent).toContain("Linked to Store");
});

it("shows a linked refund under its purchase's category, with the purchase named", () => {
  const refund = {
    ...row,
    id: "a2000000-0000-4000-8000-000000000008",
    memo: "Target refund",
    amount_cents: 1500,
    refund_of: row.id,
    refund_kind: "refund",
  };
  act(() =>
    root.render(
      <TransactionRows
        rows={[refund]}
        parentCategory={{ [row.id]: "Home:Furnishings" }}
        paysBack={{ [row.id]: "Target" }}
      />,
    ),
  );
  expect(host.querySelector(".ui-tx-category")!.textContent).toBe("Home:Furnishings");
  expect(host.querySelector(".ui-transaction-summary")!.textContent).toContain("Refund of Target");
  expect(host.textContent).not.toContain("Uncategorized");
  expect(host.textContent).toContain("+$15.00");
});

// Phones hide checkboxes until Select is tapped; selecting, cancelling and Escape all move between the two modes.
it("enters and leaves Select mode without losing track of the selection", () => {
  render();
  const mode = () => host.querySelector(".ui-ledger-rows")!.getAttribute("data-select");
  expect(mode()).toBe("hover");
  click([...host.querySelectorAll("button")].find((b) => b.textContent === "Select")!);
  expect(mode()).toBe("on");
  // in Select mode a tap on the row selects it instead of opening it
  click(host.querySelector("summary")!);
  expect(host.querySelector("details")!.open).toBe(false);
  expect(host.textContent).toContain("1 selected");
  click([...host.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!);
  expect(mode()).toBe("hover");
  expect(host.textContent).not.toContain("1 selected");
  click([...host.querySelectorAll("button")].find((b) => b.textContent === "Select")!);
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  });
  expect(mode()).toBe("hover");
});

it("labels pending and dropped rows in the amount column instead of the title", () => {
  render([
    { ...row, pending: true },
    { ...row, id: "a2000000-0000-4000-8000-000000000007", stale: true },
  ]);
  const statuses = [...host.querySelectorAll(".ui-tx-status")].map((e) => e.textContent);
  expect(statuses).toEqual(["Pending", "Dropped by bank"]);
  expect([...host.querySelectorAll(".ui-tx-title")].map((e) => e.textContent)).toEqual([
    "Shop",
    "Shop",
  ]);
});

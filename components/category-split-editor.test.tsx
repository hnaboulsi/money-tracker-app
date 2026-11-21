// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
const actions = vi.hoisted(() => ({ setTransactionSplits: vi.fn(), updateTxn: vi.fn() }));
vi.mock("@/app/actions", () => actions);
import { CategorySplitEditor } from "./category-split-editor";
import { TransactionEditor } from "./transaction-editor";
import type { CategoryAllocation } from "@/lib/category-splits";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const close = vi.fn();
const id = "a4000000-0000-4000-8000-000000000001";
const splits: CategoryAllocation[] = [
  { category: "Food", amount_cents: 2500, description: "Groceries" },
  { category: "Home", amount_cents: 1500, description: "" },
];
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.clearAllMocks();
  actions.setTransactionSplits.mockResolvedValue({ allocations: splits });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
function render(allocations: CategoryAllocation[] = []) {
  act(() =>
    root.render(
      <CategorySplitEditor
        id={id}
        amount_cents={-4000}
        category="Shopping"
        allocations={allocations}
        onClose={close}
      />,
    ),
  );
}
function type(label: string, value: string) {
  const input = [...host.querySelectorAll("label")]
    .find((l) => l.textContent === label)!
    .querySelector("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function click(text: string) {
  act(() => [...host.querySelectorAll("button")].find((b) => b.textContent === text)!.click());
}
async function submit() {
  await act(async () => {
    host
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}
it("shows a live exact-cent balance, saves descriptions once, and has no Done action", async () => {
  render();
  type("Category 1", "Food");
  type("Amount 1", "25.00");
  type("Description 1 (optional)", "Groceries");
  expect(host.textContent).toContain("$15.00 remaining");
  type("Category 2", "Home");
  type("Amount 2", "15.00");
  expect(host.textContent).toContain("$0.00 remaining");
  await submit();
  expect(actions.setTransactionSplits).toHaveBeenCalledExactlyOnceWith(id, splits, [], -4000);
  expect(close).toHaveBeenCalledOnce();
  expect(host.textContent).not.toContain("Done");
});
it("lets the first row take the rest, so splitting off one item is a category and an amount", async () => {
  render();
  expect(host.querySelector<HTMLInputElement>('input[value="Shopping"]')).not.toBeNull();
  expect(host.textContent).toContain("$0.00 remaining");
  expect(host.textContent).toContain("Takes whatever the other rows leave");
  type("Category 2", "Home");
  type("Amount 2", "15.00");
  expect(
    [...host.querySelectorAll("label")]
      .find((l) => l.textContent === "Amount 1")!
      .querySelector("input")!.value,
  ).toBe("25.00");
  await submit();
  expect(actions.setTransactionSplits).toHaveBeenCalledExactlyOnceWith(
    id,
    [
      { category: "Shopping", amount_cents: 2500, description: "" },
      { category: "Home", amount_cents: 1500, description: "" },
    ],
    [],
    -4000,
  );
});
it("fills the remaining amount into the empty row with one tap", () => {
  render();
  type("Amount 1", "10.00");
  type("Category 2", "Home");
  expect(host.textContent).toContain("$30.00 remaining");
  click("Fill remaining $30.00");
  expect(
    [...host.querySelectorAll("label")]
      .find((l) => l.textContent === "Amount 2")!
      .querySelector("input")!.value,
  ).toBe("30.00");
  expect(host.textContent).toContain("$0.00 remaining");
});
it("keeps drafts on invalid amounts, unbalanced totals, failed saves and stale conflicts", async () => {
  render(splits);
  type("Amount 1", "25.001");
  await submit();
  expect(actions.setTransactionSplits).not.toHaveBeenCalled();
  expect(host.textContent).toContain("two decimal places");
  type("Amount 1", "24.00");
  await submit();
  expect(host.textContent).toContain("exactly 40.00");
  type("Amount 1", "25.00");
  actions.setTransactionSplits.mockResolvedValue({ error: "Splits changed elsewhere" });
  await submit();
  expect(close).not.toHaveBeenCalled();
  expect(host.textContent).toContain("changed elsewhere");
  expect(host.querySelector<HTMLInputElement>('input[value="Groceries"]')?.value).toBe("Groceries");
});
it("edits rows, adds/removes categories, and removes the whole split using its original baseline", async () => {
  render(splits);
  click("+ Add category");
  expect(host.querySelectorAll('input[role="combobox"]')).toHaveLength(3);
  act(() =>
    host.querySelector<HTMLButtonElement>('button[aria-label="Remove allocation 3"]')!.click(),
  );
  expect(host.querySelectorAll('input[role="combobox"]')).toHaveLength(2);
  await act(async () => click("Remove split"));
  expect(actions.setTransactionSplits).toHaveBeenCalledExactlyOnceWith(id, [], splits, -4000);
  expect(close).toHaveBeenCalledOnce();
});
it("keeps default editing simple, opens splitting alongside Category, and avoids nested forms", () => {
  const t = {
    id,
    memo: "Walmart",
    amount_cents: -4000,
    date: "2026-10-01",
    account_id: "account",
    category: "Shopping",
    note: null,
    spending_type: "auto",
  };
  act(() => root.render(<TransactionEditor t={t} accounts={[]} allocations={[]} canSplit />));
  expect(host.querySelector('input[name="category"]')).not.toBeNull();
  expect(host.querySelector('form[aria-label="Category splits"]')).toBeNull();
  click("Split categories");
  expect(host.querySelectorAll("form")).toHaveLength(2);
  expect(host.querySelector("form form")).toBeNull();
  click("Cancel");
  expect(actions.setTransactionSplits).not.toHaveBeenCalled();
  act(() => root.render(<TransactionEditor t={t} accounts={[]} allocations={splits} canSplit />));
  expect(host.querySelector('input[name="category"]')?.getAttribute("type")).toBe("hidden");
  expect(host.textContent).toContain("Split across 2 categories");
  expect(host.textContent).toContain("Groceries");
});

it("shows Counts as directly for incoming money and waits for manual income classification", async () => {
  const t = {
    id,
    memo: "Deposit",
    amount_cents: 1000,
    date: "2026-10-01",
    account_id: "account",
    category: "Shopping",
    note: null,
    spending_type: "auto",
  };
  act(() =>
    root.render(
      <TransactionEditor
        t={t}
        accounts={[{ id: "account", name: "Bank", hidden: false }]}
        allocations={[]}
        canSplit
      />,
    ),
  );
  const select = host.querySelector<HTMLSelectElement>('select[name="spending_type"]')!;
  expect(select.closest("details")).toBeNull();
  expect(select.value).toBe("auto");
  expect(host.textContent).toContain("Spending credit (reduces spending)");
  expect(actions.updateTxn).not.toHaveBeenCalled();
  await act(async () => {
    select.value = "income";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(actions.updateTxn).toHaveBeenCalledOnce();
  expect(actions.updateTxn.mock.calls[0][0].get("spending_type")).toBe("income");
  expect(host.textContent).not.toContain("Done");
});

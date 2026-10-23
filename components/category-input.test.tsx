// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CategoryInput } from "./category-input";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  document.body.innerHTML = `<datalist id="categories">${["Food:Groceries", "Food:Restaurants", "Shopping", "Home", "Transport"].map((c) => `<option value="${c}"></option>`).join("")}</datalist>`;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});
const field = () => host.querySelector<HTMLInputElement>('input[role="combobox"]')!;
const options = () => [...host.querySelectorAll('[role="option"]')].map((o) => o.textContent);
function type(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const key = (k: string) =>
  act(() => {
    field().dispatchEvent(
      new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }),
    );
  });

it("offers the most used categories on focus and narrows them as you type, prefix matches first", () => {
  act(() => root.render(<CategoryInput aria-label="Category" />));
  act(() => field().focus());
  expect(options()).toEqual([
    "Food:Groceries",
    "Food:Restaurants",
    "Shopping",
    "Home",
    "Transport",
  ]);
  expect(field().getAttribute("aria-expanded")).toBe("true");
  type("o");
  expect(options()).toEqual(
    ["Food:Groceries", "Food:Restaurants", "Shopping", "Home", "Transport"].filter((c) =>
      c.toLowerCase().includes("o"),
    ),
  );
  type("ho");
  expect(options()[0]).toBe("Home");
});
it("picks with the keyboard, and Escape closes the list without reaching outer handlers", () => {
  const pick = vi.fn(),
    outer = vi.fn();
  act(() => root.render(<CategoryInput aria-label="Category" onPick={pick} onKeyDown={outer} />));
  act(() => field().focus());
  type("tra");
  key("ArrowDown");
  expect(field().getAttribute("aria-activedescendant")).not.toBeNull();
  key("Enter");
  expect(pick).toHaveBeenCalledWith("Transport");
  expect(outer).not.toHaveBeenCalled();
  act(() => field().focus());
  type("s");
  key("Escape");
  expect(options()).toEqual([]);
  expect(outer).not.toHaveBeenCalled();
  key("Escape");
  expect(outer).toHaveBeenCalledOnce();
});
it("tapping a choice fills the field as an ordinary edit and saves an autosaving form right away", () => {
  const submit = vi.fn((e: Event) => e.preventDefault());
  act(() =>
    root.render(
      <form data-autosave="">
        <CategoryInput name="category" aria-label="Category" />
      </form>,
    ),
  );
  host.querySelector("form")!.addEventListener("submit", submit);
  act(() => field().focus());
  act(() => host.querySelectorAll<HTMLElement>('[role="option"]')[2].click());
  expect(field().value).toBe("Shopping");
  expect(submit).toHaveBeenCalledOnce();
  expect(options()).toEqual([]);
});
it("a tap holds focus in the field on every browser, so the choice lands before the list closes (iPhone Safari focuses on mousedown)", () => {
  const pick = vi.fn();
  act(() => root.render(<CategoryInput aria-label="Category" onPick={pick} />));
  act(() => field().focus());
  const option = host.querySelectorAll<HTMLElement>('[role="option"]')[1];
  for (const type of ["pointerdown", "mousedown"]) {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true });
    act(() => {
      option.dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(true);
  }
  act(() => option.click());
  expect(pick).toHaveBeenCalledWith("Food:Restaurants");
  // one line per choice: the group is a muted prefix in the same line, not a second column
  expect(option.querySelectorAll(":scope > span")).toHaveLength(1);
});
it("an autosaving editor never saves half-typed text: pauses don't save it, leaving puts the saved value back, and Enter makes a new category", () => {
  const typed = vi.fn(),
    submit = vi.fn((e: Event) => e.preventDefault());
  act(() =>
    root.render(
      <form data-autosave="" onInput={typed}>
        <CategoryInput name="category" aria-label="Category" defaultValue="Home" />
        <button type="submit" hidden />
      </form>,
    ),
  );
  host.querySelector("form")!.addEventListener("submit", submit);
  act(() => field().focus());
  type("Inc");
  expect(typed).not.toHaveBeenCalled();
  act(() => field().blur());
  expect(field().value).toBe("Home");
  // an existing category, in any case, saves in its own spelling
  act(() => field().focus());
  type("shopping");
  expect(typed).toHaveBeenCalledOnce();
  act(() => field().blur());
  expect(field().value).toBe("Shopping");
  // a brand-new name is saved only on Enter
  act(() => field().focus());
  type("Pets");
  act(() => {
    field().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
  });
  act(() => field().blur());
  expect(field().value).toBe("Pets");
});

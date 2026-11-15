// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PeriodMenu } from "./period-menu";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <>
        <PeriodMenu>
          <summary tabIndex={0}>Month</summary>
          <form onSubmit={(e) => e.preventDefault()}>
            <input aria-label="Month" />
            <button>Go</button>
          </form>
          <a href="#picked">This month</a>
        </PeriodMenu>
        <button id="outside">Outside</button>
      </>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const menu = () => host.querySelector("details")!;
const dispatch = (target: Element | Document, event: Event) =>
  act(() => {
    target.dispatchEvent(event);
  });
test("outside pointer dismisses while interaction inside remains open", () => {
  menu().open = true;
  dispatch(host.querySelector("input")!, new Event("pointerdown", { bubbles: true }));
  expect(menu().open).toBe(true);
  dispatch(host.querySelector("#outside")!, new Event("pointerdown", { bubbles: true }));
  expect(menu().open).toBe(false);
});
test("Escape closes and returns focus to the trigger; Tab focus leaving also dismisses", () => {
  menu().open = true;
  dispatch(document, new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(menu().open).toBe(false);
  expect(document.activeElement).toBe(host.querySelector("summary"));
  menu().open = true;
  dispatch(host.querySelector("#outside")!, new FocusEvent("focusin", { bubbles: true }));
  expect(menu().open).toBe(false);
});
test("selection and valid form submission dismiss without requiring navigation to a different period", () => {
  menu().open = true;
  dispatch(host.querySelector("a")!, new MouseEvent("click", { bubbles: true }));
  expect(menu().open).toBe(false);
  menu().open = true;
  dispatch(host.querySelector("form")!, new Event("submit", { bubbles: true, cancelable: true }));
  expect(menu().open).toBe(false);
});

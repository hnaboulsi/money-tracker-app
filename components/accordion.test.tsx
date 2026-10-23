// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Accordion } from "./accordion";
import { AutoForm } from "./auto-form";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const render = (ui: React.ReactNode) => act(() => root.render(ui));
const q = <T extends Element>(s: string) => host.querySelector<T>(s)!;
const click = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
const type = (el: HTMLInputElement, v: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const key = (k: string, el: Element | Document = document) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  });
const tick = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

describe("Accordion", () => {
  const rows = () => (
    <Accordion>
      <ul>
        {[1, 2, 3].map((i) => (
          <li key={i} data-acc-item="">
            <label data-acc-keep="">
              <input type="checkbox" id={`cb${i}`} />
            </label>
            <details data-acc="" id={`d${i}`}>
              <summary id={`s${i}`}>Row {i}</summary>
              <div>panel {i}</div>
            </details>
          </li>
        ))}
      </ul>
      <button id="outside">outside</button>
    </Accordion>
  );
  const open = () => [1, 2, 3].filter((i) => (q(`#d${i}`) as HTMLDetailsElement).open);
  const setOpen = async (i: number, v: boolean) => {
    act(() => {
      (q(`#d${i}`) as HTMLDetailsElement).open = v;
    });
    await tick();
  };

  it("keeps one row open and closes it on Escape or an outside click, but not on a checkbox click", async () => {
    render(rows());
    await setOpen(1, true);
    await setOpen(2, true);
    expect(open()).toEqual([2]);
    click(q("#cb3"));
    await tick();
    expect(open()).toEqual([2]);
    key("Escape");
    await tick();
    expect(open()).toEqual([]);
    await setOpen(1, true);
    click(q("#outside"));
    await tick();
    expect(open()).toEqual([]);
  });
  it("saves a row's autosave form when it closes, and refuses to close on an invalid one", async () => {
    const save = vi.fn(async () => undefined);
    render(
      <Accordion>
        <details data-acc="" id="d1">
          <summary id="s1">r</summary>
          <AutoForm action={save}>
            <input name="memo" required defaultValue="x" />
          </AutoForm>
        </details>
        <button id="outside">o</button>
      </Accordion>,
    );
    const d = q<HTMLDetailsElement>("#d1");
    act(() => {
      d.open = true;
    });
    await tick();
    type(q<HTMLInputElement>("input[name=memo]"), "changed");
    act(() => {
      d.open = false;
    });
    await tick();
    expect(save).toHaveBeenCalledOnce();
    act(() => {
      d.open = true;
    });
    await tick();
    type(q<HTMLInputElement>("input[name=memo]"), "");
    click(q("#outside"));
    await tick();
    expect(d.open).toBe(true);
  });
});

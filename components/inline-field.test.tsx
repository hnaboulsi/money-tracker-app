// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const quickEdit = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/app/actions", () => ({ quickEdit }));
import { InlineField } from "./inline-field";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  quickEdit.mockClear();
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

describe("InlineField", () => {
  const mount = () =>
    render(
      <details className="group" open>
        <summary>
          <InlineField id="t1" field="note" value={null} label="Shop" />
        </summary>
      </details>,
    );
  it("edits in place, saves on Enter, and Escape cancels without saving", async () => {
    mount();
    click(q("button"));
    await tick();
    expect(q("input")).toBeTruthy();
    type(q<HTMLInputElement>("input"), "lunch");
    key("Escape", q("input"));
    await tick();
    expect(quickEdit).not.toHaveBeenCalled();
    click(q("button"));
    await tick();
    type(q<HTMLInputElement>("input"), "lunch");
    key("Enter", q("input"));
    await tick();
    const fd = quickEdit.mock.calls[0] as unknown as [FormData];
    expect([fd[0].get("id"), fd[0].get("note")]).toEqual(["t1", "lunch"]);
    expect(q("button").textContent).toBe("lunch");
  });

  it("saves an existing category on leaving, in its saved spelling, but drops half-typed text", async () => {
    render(
      <>
        <datalist id="categories">
          <option value="Food & Dining:Groceries" />
        </datalist>
        <details className="group" open>
          <summary>
            <InlineField id="c1" field="category" value={null} label="Shop" />
          </summary>
        </details>
      </>,
    );
    click(q("summary button"));
    await tick();
    type(q<HTMLInputElement>("summary input"), "Din");
    act(() => {
      q<HTMLInputElement>("summary input").blur();
    });
    await tick();
    expect(quickEdit).not.toHaveBeenCalled();
    expect(q("summary button").textContent).toBe("Uncategorized");
    click(q("summary button"));
    await tick();
    type(q<HTMLInputElement>("summary input"), "food & dining:groceries");
    act(() => {
      q<HTMLInputElement>("summary input").blur();
    });
    await tick();
    expect((quickEdit.mock.calls[0] as unknown as [FormData])[0].get("category")).toBe(
      "Food & Dining:Groceries",
    );
  });

  it("the inline note saves after a typing pause and stays open for more typing", async () => {
    render(
      <details className="group" open>
        <summary>
          <InlineField id="t2" field="note" value={null} label="Shop" />
        </summary>
      </details>,
    );
    click(q("button"));
    await tick();
    type(q<HTMLInputElement>("input"), "typed");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1100));
    });
    expect(quickEdit).toHaveBeenCalledOnce();
    expect(q("input")).toBeTruthy();
  });
  it("the inline note allows 300 characters, the limit the assistant tools use", async () => {
    render(
      <details className="group" open>
        <summary>
          <InlineField id="t4" field="note" value={null} label="Shop" />
        </summary>
      </details>,
    );
    click(q("button"));
    await tick();
    expect(q<HTMLInputElement>("input").maxLength).toBe(300);
  });

  it("Enter during a typing-pause save still saves the latest text and closes the field", async () => {
    let finish: () => void = () => {};
    quickEdit.mockImplementationOnce(
      () =>
        new Promise<undefined>((r) => {
          finish = () => r(undefined);
        }),
    );
    render(
      <details className="group" open>
        <summary>
          <InlineField id="t3" field="note" value={null} label="Shop" />
        </summary>
      </details>,
    );
    click(q("button"));
    await tick();
    type(q<HTMLInputElement>("input"), "first draft");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1000));
    }); // the pause save is now running
    type(q<HTMLInputElement>("input"), "first draft, finished");
    key("Enter", q("input"));
    await tick();
    expect(q("input")).toBeTruthy(); // still waiting for the first save
    await act(async () => {
      finish();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(host.querySelector("input")).toBeNull();
    expect(quickEdit.mock.calls.map((c) => (c as unknown as [FormData])[0].get("note"))).toEqual([
      "first draft",
      "first draft, finished",
    ]);
    expect(
      quickEdit.mock.calls.map(
        (c) => JSON.parse(String((c as unknown as [FormData])[0].get("_before"))).note,
      ),
    ).toEqual(["", "first draft"]);
    expect(q("button").textContent).toBe("first draft, finished");
  });
  it("leaving the field during a running save also closes it afterwards", async () => {
    let finish: () => void = () => {};
    quickEdit.mockImplementationOnce(
      () =>
        new Promise<undefined>((r) => {
          finish = () => r(undefined);
        }),
    );
    render(
      <details className="group" open>
        <summary>
          <InlineField id="t4" field="note" value={null} label="Shop" />
        </summary>
      </details>,
    );
    click(q("button"));
    await tick();
    type(q<HTMLInputElement>("input"), "typed");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1000));
    });
    act(() => {
      q<HTMLInputElement>("input").blur();
    });
    await act(async () => {
      finish();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(host.querySelector("input")).toBeNull();
  });
});

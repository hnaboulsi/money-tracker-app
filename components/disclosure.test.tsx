// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LazyDetails, EditPanel, OverflowMenu, AddPanel } from "./disclosure";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const click = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
test("read summary precedes edit and closed rows do not mount forms or dropdowns", () => {
  act(() =>
    root.render(
      <LazyDetails summary="Saved record">
        <EditPanel
          form={
            <form>
              <label>
                Note
                <input defaultValue="Saved note" />
              </label>
              <select>
                <option>Large picker</option>
              </select>
            </form>
          }
        >
          <p>Saved note</p>
        </EditPanel>
      </LazyDetails>,
    ),
  );
  expect(host.querySelector("form")).toBeNull();
  expect(host.querySelector("option")).toBeNull();
  act(() => {
    const details = host.querySelector("details")!;
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
  expect(host.textContent).toContain("Saved note");
  expect(host.querySelector("form")).toBeNull();
  click([...host.querySelectorAll("button")].find((b) => b.textContent === "Edit")!);
  expect(host.querySelector("p")).toBeNull();
  expect(host.querySelector("input")?.value).toBe("Saved note");
  expect(host.querySelectorAll("option")).toHaveLength(1);
  click([...host.querySelectorAll("button")].find((b) => b.textContent === "Done")!);
  expect(host.querySelector("form")).toBeNull();
  expect(host.textContent).toContain("Saved note");
});
test("Add and overflow children mount on demand, and outside click dismisses the menu", () => {
  act(() =>
    root.render(
      <>
        <AddPanel label="+ Add">
          <form>
            <input aria-label="New name" />
          </form>
        </AddPanel>
        <OverflowMenu>
          <button>Delete record</button>
        </OverflowMenu>
        <button id="outside">Outside</button>
      </>,
    ),
  );
  expect(host.querySelector("form")).toBeNull();
  expect(host.textContent).not.toContain("Delete record");
  click(host.querySelector('button[aria-label="More actions"]')!);
  expect(host.textContent).toContain("Delete record");
  act(() =>
    host.querySelector("#outside")!.dispatchEvent(new Event("pointerdown", { bubbles: true })),
  );
  expect(host.textContent).not.toContain("Delete record");
  click([...host.querySelectorAll("button")].find((b) => b.textContent === "+ Add")!);
  expect(host.querySelector("form")).not.toBeNull();
});

test("record actions share one compact group and Escape restores the menu trigger", () => {
  act(() =>
    root.render(
      <EditPanel
        form={<input aria-label="Edit value" />}
        actions={
          <OverflowMenu>
            <button>Remove record</button>
          </OverflowMenu>
        }
      />,
    ),
  );
  const group = host.querySelector(".ui-record-actions")!;
  expect(group.querySelectorAll("button")).toHaveLength(2);
  const more = group.querySelector('[aria-label="More actions"]') as HTMLButtonElement;
  click(more);
  act(() =>
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    ),
  );
  expect(host.querySelector(".ui-menu")).toBeNull();
  expect(document.activeElement).toBe(more);
});

test("dialog interior padding retains a draft while a true backdrop click closes", () => {
  act(() =>
    root.render(
      <AddPanel label="+ New record">
        <input defaultValue="Draft" />
      </AddPanel>,
    ),
  );
  click(host.querySelector("button")!);
  const dialog = host.querySelector("dialog")!;
  dialog.getBoundingClientRect = () => ({ left: 20, right: 300, top: 30, bottom: 400 }) as DOMRect;
  act(() =>
    dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 24, clientY: 100 })),
  );
  expect(dialog.open).toBe(true);
  expect(dialog.querySelector("input")?.value).toBe("Draft");
  act(() =>
    dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 5, clientY: 5 })),
  );
  expect(dialog.open).toBe(false);
});
test("Done saves the edit form before closing, and stays open with the error when the save fails", async () => {
  const { AutoForm } = await import("./auto-form");
  const save = vi.fn(
    async (fd: FormData): Promise<{ saved?: Record<string, string>; error?: string }> => ({
      saved: { id: "r1", memo: String(fd.get("memo")) },
    }),
  );
  act(() =>
    root.render(
      <EditPanel
        form={
          <AutoForm manual action={save}>
            <input type="hidden" name="id" value="r1" />
            <input aria-label="Memo" name="memo" defaultValue="Old" />
          </AutoForm>
        }
      >
        <p>View</p>
      </EditPanel>,
    ),
  );
  const done = () =>
    act(async () => {
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent === "Done")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  click([...host.querySelectorAll("button")].find((b) => b.textContent === "Edit")!);
  const input = host.querySelector<HTMLInputElement>('input[name="memo"]')!;
  act(() => {
    input.value = "New";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  save.mockResolvedValueOnce({ error: "Nope" });
  await done();
  expect(save).toHaveBeenCalledTimes(1);
  expect(host.querySelector("form")).not.toBeNull();
  expect(host.textContent).toContain("Nope");
  await done();
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1][0].get("memo")).toBe("New");
  expect(host.querySelector("form")).toBeNull();
  expect(host.textContent).toContain("View");
});
test("queued scroll without movement leaves a newly opened menu usable; new movement dismisses it", () => {
  act(() =>
    root.render(
      <OverflowMenu>
        <button>Action</button>
      </OverflowMenu>,
    ),
  );
  const trigger = host.querySelector('button[aria-label="More actions"]')!;
  let top = 0;
  trigger.getBoundingClientRect = () =>
    ({ left: 0, top, right: 40, bottom: top + 36, width: 40, height: 36 }) as DOMRect;
  click(trigger);
  act(() => document.dispatchEvent(new Event("scroll")));
  expect(host.querySelector(".ui-menu")).not.toBeNull();
  top = 20;
  act(() => document.dispatchEvent(new Event("scroll")));
  expect(host.querySelector(".ui-menu")).toBeNull();
});

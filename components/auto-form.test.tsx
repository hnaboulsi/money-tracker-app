// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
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

describe("AutoForm", () => {
  it("keeps settings feedback inline and clears success while preserving failed-save feedback", async () => {
    vi.useFakeTimers();
    try {
      const save = vi
        .fn<(fd: FormData) => Promise<{ error: string } | undefined>>()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ error: "Offline" });
      render(
        <AutoForm feedback="inline" className="group-row" action={save}>
          <input name="enabled" type="checkbox" />
        </AutoForm>,
      );
      click(q("input"));
      await act(async () => {
        await Promise.resolve();
      });
      expect(q("[role=status]").tagName).toBe("SPAN");
      expect(q("[role=status]").textContent).toBe("Saved");
      expect(host.querySelector("p")).toBeNull();
      await act(async () => {
        vi.advanceTimersByTime(2300);
      });
      expect(q("[role=status]").textContent).toBe("");
      click(q("input"));
      await act(async () => {
        await Promise.resolve();
      });
      expect(q("[role=alert]").textContent).toContain("Offline");
      await act(async () => {
        vi.advanceTimersByTime(3000);
      });
      expect(q("[role=alert]").textContent).toContain("Retry save");
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves a date immediately without waiting for blur or a typing pause", async () => {
    const save = vi.fn<(fd: FormData) => Promise<undefined>>(async () => undefined);
    render(
      <AutoForm action={save}>
        <input name="date" type="date" defaultValue="2026-11-11" />
      </AutoForm>,
    );
    type(q<HTMLInputElement>("input[name=date]"), "2026-11-10");
    await tick();
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0][0].get("date")).toBe("2026-11-10");
  });

  it("Escape puts back the last saved text without saving, and is left alone when nothing was typed", async () => {
    const save = vi.fn<(fd: FormData) => Promise<undefined>>(async () => undefined);
    const escaped: boolean[] = [];
    render(
      <div
        onKeyDown={(e) => {
          escaped.push(e.defaultPrevented);
        }}
      >
        <AutoForm action={save}>
          <input name="memo" defaultValue="Old" />
        </AutoForm>
      </div>,
    );
    const memo = q<HTMLInputElement>("input[name=memo]");
    type(memo, "typed by mistake");
    key("Escape", memo);
    expect(memo.value).toBe("Old");
    key("Escape", memo);
    expect(escaped).toEqual([true, false]);
    act(() => {
      memo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    await tick();
    expect(save).not.toHaveBeenCalled();
  });

  it("waits for the latest draft before following a link and keeps failed saves visible", async () => {
    let finish!: () => void;
    const save = vi
      .fn<(fd: FormData) => Promise<{ error: string } | undefined>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ error: "Offline" });
          }),
      )
      .mockResolvedValue(undefined);
    render(
      <>
        <AutoForm action={save}>
          <input name="memo" defaultValue="Old" />
        </AutoForm>
        <a href="/next">Next</a>
      </>,
    );
    const navigated = vi.fn((e: MouseEvent) => e.preventDefault());
    q<HTMLAnchorElement>("a").addEventListener("click", navigated);
    type(q<HTMLInputElement>("input[name=memo]"), "Latest");
    click(q("a"));
    expect(navigated).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(navigated).not.toHaveBeenCalled();
    expect(q("[role=alert]").textContent).toContain("Offline");
    expect(q<HTMLInputElement>("input[name=memo]").value).toBe("Latest");
    click(q("a"));
    await tick();
    expect(navigated).toHaveBeenCalledOnce();
    expect(save.mock.calls[1][0].get("memo")).toBe("Latest");
  });

  it("guards reload while saving and allows it once acknowledged", async () => {
    const save = vi.fn<(fd: FormData) => Promise<undefined>>(async () => undefined);
    render(
      <AutoForm action={save}>
        <input name="memo" defaultValue="Old" />
      </AutoForm>,
    );
    type(q<HTMLInputElement>("input[name=memo]"), "Latest");
    const unload = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(unload);
    });
    expect(unload.defaultPrevented).toBe(true);
    await tick();
    expect(save).toHaveBeenCalledOnce();
    const savedUnload = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(savedUnload);
    });
    expect(savedUnload.defaultPrevented).toBe(false);
  });

  it("shows rejected requests and retries without losing the draft", async () => {
    const save = vi
      .fn<(fd: FormData) => Promise<undefined>>(async () => undefined)
      .mockRejectedValueOnce(new Error("Network down"));
    render(
      <AutoForm action={save}>
        <input name="memo" defaultValue="Old" />
      </AutoForm>,
    );
    type(q<HTMLInputElement>("input[name=memo]"), "Latest");
    act(() => q<HTMLFormElement>("form").requestSubmit());
    await tick();
    expect(q("[role=alert]").textContent).toContain("Could not save");
    click(q("button:not([hidden])"));
    await tick();
    expect(save.mock.calls[1][0].get("memo")).toBe("Latest");
    expect(host.textContent).toContain("Saved");
    expect(q<HTMLInputElement>("input[name=memo]").value).toBe("Latest");
  });

  it("flushes a typing timer on unmount", async () => {
    const save = vi.fn<(fd: FormData) => Promise<undefined>>(async () => undefined);
    render(
      <AutoForm action={save}>
        <input name="memo" defaultValue="Old" />
      </AutoForm>,
    );
    type(q<HTMLInputElement>("input[name=memo]"), "Latest");
    render(<p>Another page</p>);
    await tick();
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0]?.get("memo")).toBe("Latest");
  });

  it("flushes the latest detached draft after an in-flight save", async () => {
    let finish!: () => void;
    const save = vi.fn(async (fd: FormData) => {
      if (save.mock.calls.length === 1)
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      return {
        saved: Object.fromEntries([...fd].filter(([k]) => k !== "_before")) as Record<
          string,
          string
        >,
      };
    });
    render(
      <AutoForm action={save}>
        <input name="id" type="hidden" value="iou" />
        <input name="memo" defaultValue="Old" />
      </AutoForm>,
    );
    type(q<HTMLInputElement>("input[name=memo]"), "First");
    act(() => q<HTMLFormElement>("form").requestSubmit());
    type(q<HTMLInputElement>("input[name=memo]"), "Latest");
    render(<p>Another page</p>);
    await act(async () => finish());
    expect(save.mock.calls.map(([fd]) => fd.get("memo"))).toEqual(["First", "Latest"]);
    expect(JSON.parse(String(save.mock.calls[1][0].get("_before"))).memo).toBe("First");
  });
  it("keeps newer text through an older server refresh and a failed queued save", async () => {
    let finish!: () => void;
    const save = vi
      .fn<(data: FormData) => Promise<{ error: string } | undefined>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve(undefined);
          }),
      )
      .mockResolvedValueOnce({ error: "Connection lost" })
      .mockResolvedValue(undefined);
    const editor = (memo: string) => (
      <>
        <AutoForm action={save}>
          <input name="id" type="hidden" value="flight" />
          <textarea name="memo" defaultValue={memo} />
        </AutoForm>
        <button id="outside">Outside</button>
      </>
    );
    render(editor("Original"));
    const memo = q<HTMLTextAreaElement>("textarea");
    act(() => {
      memo.focus();
      memo.value = "First";
      q<HTMLFormElement>("form").requestSubmit();
    });
    act(() => {
      memo.value = "Latest";
      q<HTMLButtonElement>("#outside").focus();
    });
    render(editor("First"));
    expect(memo.value).toBe("Latest");
    await act(async () => finish());
    expect(save.mock.calls.map(([fd]) => fd.get("memo"))).toEqual(["First", "Latest"]);
    expect(memo.value).toBe("Latest");
    expect(host.textContent).toContain("Connection lost");
    act(() => q<HTMLFormElement>("form").requestSubmit());
    await tick();
    expect(save.mock.calls[2][0].get("memo")).toBe("Latest");
    expect(host.textContent).toContain("Saved");
  });

  it("saves newer flight comments immediately after a slow save when focus has left", async () => {
    let finish!: () => void;
    const save = vi
      .fn<(data: FormData) => Promise<undefined>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve(undefined);
          }),
      )
      .mockResolvedValue(undefined);
    render(
      <>
        <AutoForm action={save}>
          <input name="id" type="hidden" value="flight" />
          <textarea name="memo" defaultValue="Original" />
        </AutoForm>
        <button id="outside">Outside</button>
      </>,
    );
    const memo = q<HTMLTextAreaElement>("textarea");
    act(() => {
      memo.focus();
      memo.value = "First comment";
      memo.dispatchEvent(new Event("input", { bubbles: true }));
      q<HTMLFormElement>("form").requestSubmit();
    });
    act(() => {
      memo.value = "Latest comment";
      memo.dispatchEvent(new Event("input", { bubbles: true }));
      q<HTMLButtonElement>("#outside").focus();
    });
    expect(save).toHaveBeenCalledOnce();
    expect(memo.disabled).toBe(false);
    await act(async () => finish());
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls.map(([fd]) => fd.get("memo"))).toEqual([
      "First comment",
      "Latest comment",
    ]);
    expect(memo.value).toBe("Latest comment");
  });

  function Switcher({ save }: { save: () => Promise<undefined> }) {
    const [acct, setAcct] = useState({ id: "A", name: "Alpha" });
    return (
      <>
        <button id="toB" onClick={() => setAcct({ id: "B", name: "Bravo" })} />
        <AutoForm action={save}>
          <input type="hidden" name="id" value={acct.id} />
          <input name="name" required defaultValue={acct.name} />
        </AutoForm>
      </>
    );
  }
  it("starts from the new record's values and drops old status when the record changes", async () => {
    const save = vi.fn(async () => undefined);
    render(<Switcher save={save} />);
    const name = () => q<HTMLInputElement>("input[name=name]");
    type(name(), "Alpha X");
    act(() => q<HTMLFormElement>("form").requestSubmit());
    await tick();
    expect(save).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("Saved");
    click(q("#toB"));
    await tick();
    expect(name().value).toBe("Bravo");
    expect(q<HTMLInputElement>("input[name=id]").value).toBe("B");
    expect(host.textContent).not.toContain("Saved");
    expect(save).toHaveBeenCalledOnce(); // switching never saves the old text onto the new record
  });
  it("does not copy a pending save or its status onto a different record", async () => {
    let finish!: () => void;
    const save = vi.fn<() => Promise<undefined>>(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(undefined);
        }),
    );
    render(<Switcher save={save} />);
    type(q<HTMLInputElement>("input[name=name]"), "Alpha X");
    act(() => q<HTMLFormElement>("form").requestSubmit());
    click(q("#toB"));
    expect(q<HTMLInputElement>("input[name=name]").value).toBe("Bravo");
    await act(async () => finish());
    expect(q<HTMLInputElement>("input[name=name]").value).toBe("Bravo");
    expect(host.textContent).not.toContain("Saved");
    expect(save).toHaveBeenCalledOnce();
  });

  it("saves about a second after typing stops, and never locks the field", async () => {
    const save = vi.fn(async () => undefined);
    render(
      <AutoForm action={save}>
        <input name="note" defaultValue="" />
      </AutoForm>,
    );
    const note = q<HTMLInputElement>("input[name=note]");
    type(note, "typed note");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1100));
    });
    expect(save).toHaveBeenCalledOnce();
    expect(note.disabled || note.closest("fieldset")?.disabled).toBeFalsy();
  });

  it("queues the latest comment using the first save's acknowledged original values", async () => {
    let finish!: () => void;
    const calls: FormData[] = [];
    const action = vi.fn(async (data: FormData) => {
      calls.push(data);
      if (calls.length === 1)
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      return {
        saved: Object.fromEntries([...data].filter(([k]) => k !== "_before")) as Record<
          string,
          string
        >,
      };
    });
    render(
      <>
        <AutoForm action={action}>
          <input name="id" type="hidden" value="flight" />
          <input name="memo" defaultValue="Original" />
        </AutoForm>
        <button id="outside">Outside</button>
      </>,
    );
    const memo = q<HTMLInputElement>("input[name=memo]");
    act(() => memo.focus());
    type(memo, "First");
    act(() => q<HTMLFormElement>("form").requestSubmit());
    type(memo, "Latest");
    act(() => q<HTMLButtonElement>("#outside").focus());
    await act(async () => finish());
    expect(calls).toHaveLength(2);
    expect(JSON.parse(String(calls[0].get("_before"))).memo).toBe("Original");
    expect(JSON.parse(String(calls[1].get("_before"))).memo).toBe("First");
    expect(calls[1].get("memo")).toBe("Latest");
    expect(memo.value).toBe("Latest");
  });

  it("updates untouched fields to server values without replacing typing during a save", async () => {
    let finish!: () => void;
    const action = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return { saved: { id: "flight", memo: "First", cash: "200.00" } };
    });
    render(
      <AutoForm action={action}>
        <input type="hidden" name="id" value="flight" />
        <input name="memo" defaultValue="Old" />
        <input name="cash" defaultValue="100.00" />
      </AutoForm>,
    );
    type(q<HTMLInputElement>("input[name=memo]"), "First");
    act(() => q<HTMLFormElement>("form").requestSubmit());
    type(q<HTMLInputElement>("input[name=memo]"), "Latest");
    await act(async () => finish());
    expect(q<HTMLInputElement>("input[name=cash]").value).toBe("200.00");
    expect(q<HTMLInputElement>("input[name=memo]").value).toBe("Latest");
    // The newer text started a second save; an unfinished one would hold back transitions in later tests.
    await act(async () => finish());
  });
});

describe("AutoForm with a Save button", () => {
  it("does not autosave newer typing when a manual save finishes", async () => {
    let finish!: () => void;
    const save = vi.fn<(fd: FormData) => Promise<undefined>>(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(undefined);
        }),
    );
    render(
      <AutoForm manual action={save}>
        <input name="memo" defaultValue="Old" />
      </AutoForm>,
    );
    type(q<HTMLInputElement>("input[name=memo]"), "First");
    act(() => q<HTMLFormElement>("form").requestSubmit());
    type(q<HTMLInputElement>("input[name=memo]"), "Latest");
    await act(async () => finish());
    expect(save).toHaveBeenCalledOnce();
    expect(q<HTMLInputElement>("input[name=memo]").value).toBe("Latest");
  });
  it("waits for Save, sends the original values, and keeps edits on failure", async () => {
    const save = vi
      .fn<(data: FormData) => Promise<{ error: string }>>()
      .mockResolvedValue({ error: "Changed elsewhere" });
    render(
      <>
        <AutoForm manual action={save}>
          <input type="hidden" name="id" value="record" />
          <input name="amount" defaultValue="10.00" />
        </AutoForm>
        <button id="outside">Outside</button>
      </>,
    );
    const input = q<HTMLInputElement>('input[name="amount"]');
    act(() => input.focus());
    type(input, "12.00");
    act(() => q<HTMLButtonElement>("#outside").focus());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1000));
    });
    expect(save).not.toHaveBeenCalled();
    act(() => q<HTMLFormElement>("form").requestSubmit());
    await tick();
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0][0].get("amount")).toBe("12.00");
    expect(JSON.parse(String(save.mock.calls[0][0].get("_before"))).amount).toBe("10.00");
    expect(input.value).toBe("12.00");
    expect(host.textContent).toContain("Changed elsewhere");
  });
});

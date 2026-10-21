// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Form } from "./form";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it("keeps a failed request draft and exposes a retryable inline error", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const action = vi
    .fn()
    .mockRejectedValueOnce(new Error("Network lost"))
    .mockResolvedValue(undefined);
  try {
    await act(async () =>
      root.render(
        <Form action={action}>
          <input name="memo" defaultValue="" />
          <button>Save</button>
        </Form>,
      ),
    );
    const input = host.querySelector("input")!;
    input.value = "Keep this draft";
    await act(async () => {
      host.querySelector("form")!.requestSubmit();
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(host.querySelector("[role=alert]")?.textContent).toContain("Could not save");
    expect(input.value).toBe("Keep this draft");
    expect(host.querySelector("fieldset")!.disabled).toBe(false);
    await act(async () => {
      host.querySelector("form")!.requestSubmit();
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(input.value).toBe("");
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

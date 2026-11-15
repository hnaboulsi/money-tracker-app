// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
import ErrorPage from "./error";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

// "Try again" must use retry(): reset() re-renders the same failed result without fetching the page again.
it("Try again re-fetches the page with retry(), and says when the device is offline", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host),
    retry = vi.fn();
  act(() =>
    root.render(
      <ErrorPage
        error={Object.assign(new Error("fetch failed"), { digest: "abc" })}
        retry={retry}
      />,
    ),
  );
  expect(host.textContent).toContain("Something went wrong");
  expect(host.textContent).toContain("Nothing was changed");
  act(() => host.querySelector("button")!.click());
  expect(retry).toHaveBeenCalledTimes(1);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  act(() => {
    window.dispatchEvent(new Event("offline"));
  });
  expect(host.textContent).toContain("You appear to be offline");
  act(() => root.unmount());
});

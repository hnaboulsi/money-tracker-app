// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
const nav = vi.hoisted(() => ({ path: "/", query: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.path,
  useSearchParams: () => new URLSearchParams(nav.query),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));
import { NavFeedback, usePlaceholderPresence } from "./nav-feedback";
import { MainNav } from "./main-nav";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  nav.path = "/";
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});
const render = () =>
  act(() =>
    root.render(
      <>
        <MainNav />
        <NavFeedback />
        <a href="/sheet" aria-haspopup="dialog">
          Opens a sheet
        </a>
      </>,
    ),
  );
const tab = (name: string) =>
  [...host.querySelectorAll("nav a")].find((a) => a.textContent === name)!;
const tap = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });

it("a tapped tab is selected at once, a progress bar shows if the page takes a moment, and both settle when it arrives", () => {
  render();
  expect(tab("Transactions").getAttribute("aria-current")).toBe("page");
  // jsdom would follow the link; stop it after our listener has seen the click
  window.addEventListener("click", (e) => e.preventDefault(), { once: true });
  tap(tab("Spending"));
  expect(tab("Spending").getAttribute("aria-current")).toBe("page");
  expect(host.querySelector(".nav-progress")).toBeNull();
  act(() => {
    vi.advanceTimersByTime(150);
  });
  expect(host.querySelector(".nav-progress.running")).not.toBeNull();
  nav.path = "/spending";
  render();
  expect(host.querySelector(".nav-progress.done")).not.toBeNull();
  act(() => {
    vi.advanceTimersByTime(300);
  });
  expect(host.querySelector(".nav-progress")).toBeNull();
  expect(tab("Spending").getAttribute("aria-current")).toBe("page");
});

it("links that open something in place don't start the bar", () => {
  render();
  window.addEventListener("click", (e) => e.preventDefault(), { once: true });
  tap(host.querySelector("a[aria-haspopup]")!);
  act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(host.querySelector(".nav-progress")).toBeNull();
  expect(tab("Transactions").getAttribute("aria-current")).toBe("page");
});

// loading.tsx's placeholder changes the URL as soon as it shows, but the page itself hasn't arrived yet
function Placeholder() {
  usePlaceholderPresence();
  return <p>placeholder</p>;
}
it("one bar runs from the tap, through the placeholder, until the page replaces it, then fades", () => {
  const show = (placeholder: boolean) =>
    act(() =>
      root.render(
        <>
          <MainNav />
          <NavFeedback />
          {placeholder && <Placeholder />}
        </>,
      ),
    );
  show(false);
  window.addEventListener("click", (e) => e.preventDefault(), { once: true });
  tap(tab("More"));
  act(() => {
    vi.advanceTimersByTime(150);
  });
  expect(host.querySelectorAll(".nav-progress.running")).toHaveLength(1);
  nav.path = "/more";
  show(true);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(host.querySelectorAll(".nav-progress")).toHaveLength(1);
  expect(host.querySelector(".nav-progress.running")).not.toBeNull();
  show(false);
  expect(host.querySelector(".nav-progress.done")).not.toBeNull();
  act(() => {
    vi.advanceTimersByTime(300);
  });
  expect(host.querySelector(".nav-progress")).toBeNull();
});

it("a cold load's placeholder shows the bar after a beat, and a quick one never does", () => {
  act(() =>
    root.render(
      <>
        <NavFeedback />
        <Placeholder />
      </>,
    ),
  );
  act(() => {
    vi.advanceTimersByTime(100);
  });
  expect(host.querySelector(".nav-progress")).toBeNull();
  act(() => root.render(<NavFeedback />));
  act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(host.querySelector(".nav-progress")).toBeNull();
  act(() =>
    root.render(
      <>
        <NavFeedback />
        <Placeholder />
      </>,
    ),
  );
  act(() => {
    vi.advanceTimersByTime(150);
  });
  expect(host.querySelector(".nav-progress.running")).not.toBeNull();
});

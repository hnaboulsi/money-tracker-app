// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { InvestmentChart } from "./investment-chart";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

// Nov 26 to Dec 26, up $1 a day, plus a $500 deposit on Dec 10.
const points = Array.from({ length: 31 }, (_, i) => {
  const date = new Date(Date.UTC(2026, 10, 26 + i)).toISOString().slice(0, 10);
  return { date, value_cents: 100000 + i * 100 + (date >= "2026-12-10" ? 50000 : 0) };
});
const deposit = { id: "d", date: "2026-12-10", amount_cents: 50000 };
type Props = Partial<Parameters<typeof InvestmentChart>[0]>;
const render = (props: Props = {}) => {
  act(() =>
    root.render(
      <InvestmentChart
        points={points}
        asOf="2026-12-26"
        label="Portfolio value"
        transfers={[deposit]}
        coverageFrom="2026-10-01"
        unrecognized={[]}
        {...props}
      />,
    ),
  );
  return host.textContent!;
};

test("a deposit is not counted as a gain", () => {
  const text = render();
  expect(text).toContain("+$30.00 · performance · 1M");
  expect(text).toContain("+$530.00 including transfers");
});
test("unrecognized transfers block performance only inside the selected range", () => {
  expect(render({ unrecognized: ["2024-05-03", "2026-11-26"] })).toContain(
    "+$30.00 · performance · 1M",
  );
  const text = render({ unrecognized: ["2024-05-03", "2026-12-15"] });
  expect(text).toContain("+$530.00 · value change · 1M");
  expect(text).toContain("Performance unavailable: 1 unrecognized transfer.");
});
test("says why performance is unavailable", () => {
  expect(render({ coverageFrom: null })).toContain(
    "Performance unavailable: transaction history is incomplete.",
  );
  expect(render({ coverageFrom: "2026-12-01" })).toContain(
    "transactions only go back to Dec 1, 2026.",
  );
  expect(render({ points: points.map((p, i) => ({ ...p, complete: i > 0 })) })).toContain(
    "not every account has a balance on Nov 26, 2026.",
  );
  expect(render({ points: points.map((p, i) => ({ ...p, estimated: i === 5 })) })).toContain(
    "some balances are estimated.",
  );
});
test("while hovering, the change is measured since the first date", () => {
  render();
  act(() => {
    host
      .querySelector('[role="slider"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  });
  expect(host.textContent).toContain("+$29.00 · performance · since Nov 26");
});
test("the transfers line stays while hovering before the first transfer, so the chart doesn't move", () => {
  render();
  act(() => {
    host
      .querySelector('[role="slider"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  });
  expect(host.textContent).toContain("+$0.00 including transfers");
  expect(render({ transfers: [] })).not.toContain("including transfers");
});
test("labels each gridline in dollars and explains dashes only when there are some", () => {
  const labels = () => [...host.querySelectorAll(".ui-chart-tick")].map((e) => e.textContent);
  expect(render()).not.toContain("Dashed");
  expect(labels()).toEqual(["$1,530", "$1,398", "$1,265", "$1,133", "$1,000"]);
  expect(render({ points: points.filter((_, i) => i !== 5) })).toContain(
    "Dashed: no reading that day.",
  );
  render({ points: points.map((p) => ({ ...p, value_cents: 100000 })) });
  expect(labels()).toEqual(["$1,000.00"]);
});
test("a range that reaches past the first real value says where it starts", () => {
  const recent = points.slice(9);
  expect(render({ points: recent, valuesFrom: recent[0].date })).toContain(
    "+$21.00 · performance · since Dec 5",
  );
  expect(host.textContent).toContain("Daily values start Dec 5, 2026.");
  expect(render({ valuesFrom: points[0].date })).toContain("performance · 1M");
  expect(host.textContent).not.toContain("Daily values start");
});

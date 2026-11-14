import { expect, it } from "vitest";
import { monthRange } from "./spending";

it("handles December rollover and rejects malformed months", () => {
  expect(monthRange("2026-12")).toEqual({ start: "2026-12-01", end: "2027-01-01" });
  expect(monthRange("2024-02")).toEqual({ start: "2024-02-01", end: "2024-03-01" });
  expect(monthRange("2026")).toEqual({ start: "2026-01-01", end: "2027-01-01" });
  for (const month of ["2026-00", "2026-13", "2026-1", "0000-01", "2026-10-01", "2026-10;select"])
    expect(() => monthRange(month)).toThrow();
});

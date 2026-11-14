import { describe, expect, it } from "vitest";
import { periodNav } from "./period-nav";

describe("Spending period arrows", () => {
  it("walks Last month forward to the current month, then stops", () => {
    expect(periodNav("2026-09", "2026-10")).toEqual({
      period: "2026-09",
      previous: "2026-08",
      next: "2026-10",
    });
    expect(periodNav("2026-10", "2026-10")).toEqual({
      period: "2026-10",
      previous: "2026-09",
      next: null,
    });
  });
  it("crosses year boundaries", () => {
    expect(periodNav("2026-01", "2026-10").previous).toBe("2025-12");
    expect(periodNav("2025-12", "2026-10").next).toBe("2026-01");
  });
  it("never leaves you in the future, and Previous returns to the current period", () => {
    expect(periodNav("2026-12", "2026-10")).toEqual({
      period: "2026-10",
      previous: "2026-09",
      next: null,
    });
    expect(periodNav("2027", "2026")).toEqual({ period: "2026", previous: "2025", next: null });
  });
  it("works for whole years", () => {
    expect(periodNav("2025", "2026")).toEqual({ period: "2025", previous: "2024", next: "2026" });
  });
});

import { describe, expect, test } from "vitest";
import { creditPeriod, nextFeeDate } from "./periods";

describe("creditPeriod", () => {
  test("calendar periods", () => {
    expect(creditPeriod("2026-10-20", "annual", "calendar")).toEqual({
      start: "2026-01-01",
      next: "2027-01-01",
    });
    expect(creditPeriod("2026-10-20", "semiannual", "calendar")).toEqual({
      start: "2026-07-01",
      next: "2027-01-01",
    });
    expect(creditPeriod("2026-10-20", "quarterly", "calendar")).toEqual({
      start: "2026-10-01",
      next: "2027-01-01",
    });
    expect(creditPeriod("2026-02-01", "monthly", "calendar")).toEqual({
      start: "2026-02-01",
      next: "2026-03-01",
    });
  });
  test("anniversary periods, before and after the anniversary", () => {
    expect(creditPeriod("2026-10-20", "annual", "anniversary", "2023-05-06")).toEqual({
      start: "2026-05-06",
      next: "2027-05-06",
    });
    expect(creditPeriod("2026-05-05", "annual", "anniversary", "2023-05-06")).toEqual({
      start: "2025-05-06",
      next: "2026-05-06",
    });
    expect(creditPeriod("2026-05-06", "annual", "anniversary", "2023-05-06").start).toBe(
      "2026-05-06",
    );
  });
  test("month-end anchors clamp", () => {
    expect(creditPeriod("2026-02-28", "monthly", "anniversary", "2025-01-31")).toEqual({
      start: "2026-02-28",
      next: "2026-03-31",
    });
    expect(creditPeriod("2026-02-27", "monthly", "anniversary", "2025-01-31")).toEqual({
      start: "2026-01-31",
      next: "2026-02-28",
    });
    expect(creditPeriod("2028-02-29", "annual", "anniversary", "2024-02-29").start).toBe(
      "2028-02-29",
    );
    expect(creditPeriod("2027-03-01", "annual", "anniversary", "2024-02-29").start).toBe(
      "2027-02-28",
    );
  });
});

test("an annual fee stays upcoming on the day it is due", () => {
  expect(nextFeeDate("2026-04-09", "2024-04-10")).toBe("2026-04-10");
  expect(nextFeeDate("2026-04-10", "2024-04-10")).toBe("2026-04-10");
  expect(nextFeeDate("2026-04-11", "2024-04-10")).toBe("2027-04-10");
});

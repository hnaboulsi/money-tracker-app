import { expect, test } from "vitest";
import { estimatedSegment, rangePoints } from "./value-ranges";

test("date range boundaries and estimated periods stay explicit", () => {
  const rows = [
    { date: "2026-01-01", value_cents: 100 },
    { date: "2026-07-01", value_cents: 200 },
    { date: "2026-08-14", value_cents: 300 },
  ];
  expect(rangePoints(rows, "ALL", "2026-08-14")).toEqual(rows);
  expect(rangePoints(rows, "1M", "2026-08-14")[0]).toMatchObject({
    date: "2026-07-14",
    estimated: true,
  });
  expect(estimatedSegment(rows[0], rows[1])).toBe(true);
});

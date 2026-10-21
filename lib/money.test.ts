import { describe, expect, test } from "vitest";
import { fmtDate, oweLabel, pledgeLabel, stamp, toCents } from "./money";

describe("toCents", () => {
  test.each([
    ["-12.34", -1234],
    ["5", 500],
    ["0.1", 10],
    ["$1,234.50", 123450],
    ["(12.34)", -1234],
    [".5", 50],
    ["-12.3400", -1234],
    ["+3.999", 400],
    ["-0.00", 0],
    [" 7.05 ", 705],
  ])("%s → %d", (s, c) => expect(toCents(s)).toBe(c));
  test.each(["", "abc", "1.2.3", "-"])("rejects %j", (s) => expect(() => toCents(s)).toThrow());
});

test("parses safe-boundary amounts exactly and rejects amounts beyond integer-cent precision", () => {
  expect(toCents("90071992547409.91")).toBe(Number.MAX_SAFE_INTEGER);
  expect(() => toCents("90071992547409.92")).toThrow(/large|precision/i);
  expect(() => toCents("9".repeat(400))).toThrow(/large|precision/i);
});

describe("stamp", () => {
  test("shows sync times in Pacific time, not the server's UTC", () => {
    expect(stamp("2026-10-12T16:05:00Z")).toBe("Oct 12, 2026, 9:05 AM PDT");
    expect(stamp("2026-12-12T17:05:00Z")).toBe("Dec 12, 2026, 9:05 AM PST");
  });
});

describe("fmtDate", () => {
  test("one friendly date everywhere, never shifted a day by time zones", () => {
    expect(fmtDate("2026-10-21")).toBe("Oct 21, 2026");
    expect(fmtDate("2026-01-01")).toBe("Jan 1, 2026");
    expect(fmtDate("2026-12-31T23:59:00Z")).toBe("Dec 31, 2026");
  });
});

test("pledgeLabel says which way a pledge goes", () => {
  expect(pledgeLabel(5000)).toBe("pledged to you $50.00");
  expect(pledgeLabel(-300000)).toBe("you pledged $3,000.00");
});

test("does not call a zero balance settled without an explicit status", () => {
  expect(oweLabel(0)).toBe("balance $0.00");
  expect(oweLabel(0, true)).toBe("settled");
});

import { describe, expect, test } from "vitest";
import { recurring } from "./recurring";

describe("recurring", () => {
  const m = (date: string, memo: string, amount_cents: number) => ({ date, memo, amount_cents });
  test("steady monthly charges only; not habits, one-offs or lapsed plans", () => {
    const rows = [
      m("2026-07-09", "NIMBUS *Nimbus Storage", -500),
      m("2026-08-09", "NIMBUS *Nimbus Storage", -500),
      m("2026-09-09", "NIMBUS *Nimbus Storage", -525),
      m("2026-10-09", "NIMBUS *Nimbus Storage", -500),
      m("2026-06-05", "CORNER BAGEL AND TEA", -1100),
      m("2026-07-16", "CORNER BAGEL AND TEA", -1050),
      m("2026-08-04", "CORNER BAGEL AND TEA", -1050),
      m("2026-08-09", "CORNER BAGEL AND TEA", -1200),
      m("2026-09-10", "CORNER BAGEL AND TEA", -980),
      m("2025-09-12", "Harbor Insurance", -25000),
      m("2026-05-20", "Harbor Insurance", -26000),
      m("2026-10-08", "Harbor Insurance", -27000),
      m("2026-01-05", "STREAMBOX", -600),
      m("2026-02-05", "STREAMBOX", -600),
      m("2026-03-05", "STREAMBOX", -600),
    ];
    const r = recurring(rows, "2026-10-23");
    expect(r.map((x) => x.merchant)).toEqual(["NIMBUS NIMBUS"]);
    expect(r[0]).toMatchObject({ typical_cents: 500, months: 4, yearly_cents: 6000 });
  });
});

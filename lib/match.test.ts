import { describe, expect, test } from "vitest";
import { planSync, purchaseWindow, sourceHash, type Existing, type FeedTxn } from "./match";

describe("planSync", () => {
  const ex = (o: Partial<Existing>): Existing => ({
    id: "x",
    account_id: "A",
    source_id: null,
    date: "2026-10-01",
    amount_cents: -5500,
    memo: "PATAGONIA",
    source: "manual",
    matched_at: null,
    pending: false,
    created_at: "2026-10-01T00:00:00Z",
    ...o,
  });
  const fd = (o: Partial<FeedTxn>): FeedTxn => ({
    account_id: "A",
    source_id: "s1",
    date: "2026-10-03",
    amount_cents: -5500,
    description: "PATAGONIA",
    pending: false,
    ...o,
  });

  test("merges a manual entry within 5 days, keeps its date for undo", () => {
    const p = planSync([fd({})], [ex({ id: "m" })]);
    expect(p.merges).toEqual([{ id: "m", feed: fd({}), manual_date: "2026-10-01" }]);
    expect(p.inserts).toEqual([]);
  });

  test("a posted bank row re-sent under a new ID keeps the stored row instead of importing a duplicate", () => {
    const stored = ex({ id: "old", source: "simplefin", source_id: "s-old", date: "2026-10-03" });
    const p = planSync([fd({ source_id: "s-new" })], [stored], [], new Set(["A"]));
    expect(p.inserts).toEqual([]);
    expect(p.merges).toEqual([{ id: "old", feed: fd({ source_id: "s-new" }), manual_date: null }]);
    expect(p.warnings[0]).toMatch(/changed the ID of 1/);
    // the old ID is still in the feed, so an identical row is a second purchase
    expect(
      planSync(
        [fd({ source_id: "s-old" }), fd({ source_id: "s-new" })],
        [stored],
        [],
        new Set(["A"]),
      ).inserts,
    ).toHaveLength(1);
    // a partial feed proves nothing about the old ID, and another day is another purchase
    expect(planSync([fd({ source_id: "s-new" })], [stored], [], new Set()).inserts).toHaveLength(1);
    expect(
      planSync([fd({ source_id: "s-new", date: "2026-10-04" })], [stored], [], new Set(["A"]))
        .inserts,
    ).toHaveLength(1);
  });

  test("holds possible CSV overlaps for review, even if their descriptions differ", () => {
    const result = planSync(
      [fd({})],
      [ex({ id: "csv", source: "csv", source_id: "ref:statement", memo: "different bank text" })],
    );
    expect(result.inserts).toEqual([]);
    expect(result.merges).toEqual([]);
    expect(result.reviews).toEqual([{ feed: fd({}), candidate_ids: ["csv"] }]);
    expect(planSync([fd({})], [ex({ source: "csv", amount_cents: -1 })]).inserts).toHaveLength(1);
  });

  test("ignores other amounts, other accounts, >5 days, and already matched", () => {
    const p = planSync(
      [fd({})],
      [
        ex({ id: "a", amount_cents: -5501 }),
        ex({ id: "b", account_id: "B" }),
        ex({ id: "c", date: "2026-09-27" }),
        ex({ id: "d", matched_at: "2026-10-02" }),
      ],
    );
    expect(p.merges).toEqual([]);
    expect(p.inserts).toHaveLength(1);
  });

  test("repeated equal-value purchases with the same description stay separate", () => {
    const p = planSync(
      [fd({ source_id: "s1" }), fd({ source_id: "s2" })],
      [ex({ id: "far", date: "2026-10-07" }), ex({ id: "near", date: "2026-10-02" })],
    );
    expect(p.merges).toEqual([]);
    expect(p.inserts).toHaveLength(2);
    expect(p.warnings).toHaveLength(2);
  });

  test("requires nonempty normalized matching description and a unique candidate", () => {
    expect(planSync([fd({})], [ex({ id: "m", memo: " patagonia  " })]).merges).toHaveLength(1);
    expect(planSync([fd({})], [ex({ id: "m", memo: "" })])).toMatchObject({
      merges: [],
      inserts: [fd({})],
      warnings: [expect.any(String)],
    });
  });

  test("matches a changed pending provider id only with unique description evidence", () => {
    const pending = ex({ id: "p", source: "simplefin", source_id: "old", pending: true });
    expect(planSync([fd({ source_id: "new" })], [pending]).merges).toHaveLength(1);
    expect(
      planSync([fd({ source_id: "new" }), fd({ source_id: "new2" })], [pending]).merges,
    ).toHaveLength(0);
  });

  test("deleted feed IDs stay deleted without suppressing another account", () => {
    const deleted = [{ account_id: "A", source_hash: sourceHash("s1") }];
    const result = planSync([fd({}), fd({ account_id: "B" })], [], deleted);
    expect(result.inserts).toEqual([fd({ account_id: "B" })]);
  });

  test("already stored ids are skipped; stored pending gets posted", () => {
    const p = planSync(
      [fd({ source_id: "s1" })],
      [ex({ id: "p", source: "simplefin", source_id: "s1", pending: true })],
    );
    expect(p).toMatchObject({ inserts: [], merges: [], posts: [{ id: "p" }] });
    expect(planSync([fd({})], [ex({ source: "simplefin", source_id: "s1" })])).toMatchObject({
      inserts: [],
      merges: [],
      posts: [],
    });
  });

  test("pending row that left the feed merges into its posted version, else goes stale", () => {
    const pend = ex({ id: "p", source: "simplefin", source_id: "old", pending: true });
    expect(planSync([fd({ source_id: "new" })], [pend]).merges).toEqual([
      { id: "p", feed: fd({ source_id: "new" }), manual_date: null },
    ]);
    expect(planSync([], [pend]).stale).toEqual(["p"]);
    expect(planSync([fd({ source_id: "old", pending: true })], [pend]).stale).toEqual([]);
  });

  test("only marks missing pending rows stale inside the completed request range", () => {
    const old = ex({
      id: "old",
      source: "simplefin",
      source_id: "old-id",
      pending: true,
      date: "2026-05-01",
    });
    const current = ex({
      id: "current",
      source: "simplefin",
      source_id: "current-id",
      pending: true,
      date: "2026-10-01",
    });
    expect(planSync([], [old, current], [], new Set(["A"]), "2026-09-01").stale).toEqual([
      "current",
    ]);
  });
});

describe("purchaseWindow", () => {
  test("a reimbursement can pay back a purchase that posted after it", () => {
    const w = purchaseWindow("2026-06-10", true);
    expect("2026-06-11" >= w.from && "2026-06-11" <= w.to).toBe(true);
    expect(w).toEqual({ from: "2025-06-10", to: "2026-07-11" });
    expect(purchaseWindow("2026-06-10", false).from).toBe("2026-02-10");
  });
});

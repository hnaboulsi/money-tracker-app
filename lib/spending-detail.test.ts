import { expect, it } from "vitest";
import {
  CREDITS_SELECTION,
  inGroup,
  inSelection,
  parseSelection,
  selectionQuery,
  selectionTotal,
} from "./spending-detail";
import { loadSpendingDetail } from "./spending-detail-load";
import type { Db } from "./supabase";

it("reads the drill-down from the URL, including old links to a subcategory", () => {
  expect(parseSelection("Shopping")).toEqual({
    group: "Shopping",
    category: "Shopping",
    exact: false,
  });
  expect(parseSelection("Shopping:Electronics & Software")).toEqual({
    group: "Shopping",
    category: "Shopping:Electronics & Software",
    exact: false,
  });
  expect(parseSelection("Shopping", "1")).toEqual({
    group: "Shopping",
    category: "Shopping",
    exact: true,
  });
  expect(parseSelection("Shopping:Home", "1")?.exact).toBe(false); // exact only means something for the group itself
  expect(parseSelection("")).toBeNull();
  expect(parseSelection(":Orphan")).toBeNull();
  expect(parseSelection(null, null, "1")).toEqual(CREDITS_SELECTION);
  expect(selectionQuery(CREDITS_SELECTION)).toEqual({ credits: "1" });
  expect(selectionQuery({ group: "Shopping", category: "Shopping", exact: true })).toEqual({
    category: "Shopping",
    exact: "1",
  });
  expect(selectionQuery({ group: "Shopping", category: "Shopping:Home", exact: false })).toEqual({
    category: "Shopping:Home",
  });
});

it("All, General and a subcategory pick the same rows the old drill-down did, and General is no longer the same as All", () => {
  const cats = [
    "Shopping",
    "Shopping:Home",
    "Shopping:Home:Decor",
    "Shopping:Clothing",
    "Shoppingcart",
    "Food",
  ];
  expect(cats.filter((c) => inSelection(c, { category: "Shopping", exact: false }))).toEqual([
    "Shopping",
    "Shopping:Home",
    "Shopping:Home:Decor",
    "Shopping:Clothing",
  ]);
  expect(cats.filter((c) => inSelection(c, { category: "Shopping", exact: true }))).toEqual([
    "Shopping",
  ]);
  expect(cats.filter((c) => inSelection(c, { category: "Shopping:Home", exact: false }))).toEqual([
    "Shopping:Home",
    "Shopping:Home:Decor",
  ]);
  expect(inGroup("Shoppingcart", "Shopping")).toBe(false);
});

const entries = [
  {
    id: "t1",
    entry_id: "e1",
    entry_kind: "purchase",
    allocation_id: null,
    allocation_description: null,
    spent_cents: 5000,
    date: "2026-10-05",
    display_name: "Apple Store",
    category: "Shopping:Electronics",
    refund_of: null,
    account_id: "a",
  },
  {
    id: "t2",
    entry_id: "e2",
    entry_kind: "purchase",
    allocation_id: null,
    allocation_description: null,
    spent_cents: 2000,
    date: "2026-10-04",
    display_name: "Target",
    category: "Shopping",
    refund_of: null,
    account_id: "b",
  },
  {
    id: "t3",
    entry_id: "e3",
    entry_kind: "refund",
    allocation_id: null,
    allocation_description: null,
    spent_cents: -1000,
    date: "2026-10-06",
    display_name: "Apple refund",
    category: "Shopping:Electronics",
    refund_of: "t1",
    account_id: "a",
  },
  {
    id: "t4",
    entry_id: "e4",
    entry_kind: "purchase",
    allocation_id: null,
    allocation_description: null,
    spent_cents: 700,
    date: "2026-10-03",
    display_name: "Cart",
    category: "Shopping_cart",
    refund_of: null,
    account_id: "a",
  },
  {
    id: "t5",
    entry_id: "e5",
    entry_kind: "purchase",
    allocation_id: null,
    allocation_description: null,
    spent_cents: 900,
    date: "2026-09-30",
    display_name: "Old",
    category: "Shopping",
    refund_of: null,
    account_id: "a",
  },
];
function fakeDb(spendingEntries = entries) {
  const reads: string[] = [];
  return {
    reads,
    db: {
      from(table: string) {
        let data: Record<string, unknown>[] =
          table === "spending_entries"
            ? spendingEntries
            : table === "transactions"
              ? [
                  {
                    id: "t1",
                    memo: "APPLE STORE #12",
                    date: "2026-10-05",
                    amount_cents: -5000,
                    note: "Laptop",
                    category: "Shopping:Electronics",
                    refund_of: null,
                    refund_kind: null,
                    accounts: { name: "Card" },
                  },
                  {
                    id: "t2",
                    memo: "TARGET 0042",
                    date: "2026-10-04",
                    amount_cents: -2000,
                    note: null,
                    category: "Shopping",
                    refund_of: null,
                    refund_kind: null,
                    accounts: { name: "Bank" },
                  },
                  {
                    id: "t3",
                    memo: "APPLE REFUND",
                    date: "2026-10-06",
                    amount_cents: 1000,
                    note: null,
                    category: "Shopping:Electronics",
                    refund_of: "t1",
                    refund_kind: "refund",
                    accounts: { name: "Card" },
                  },
                ]
              : [];
        reads.push(table);
        const chain = {
          select: () => chain,
          gte(k: string, v: string) {
            data = data.filter((r) => String(r[k]) >= v);
            return chain;
          },
          lt(k: string, v: string) {
            data = data.filter((r) => String(r[k]) < v);
            return chain;
          },
          eq(k: string, v: unknown) {
            data = data.filter((r) => r[k] === v);
            return chain;
          },
          gt(k: string, v: number) {
            data = data.filter((r) => Number(r[k]) > v);
            return chain;
          },
          // SQL LIKE with \ escapes, as PostgREST runs it
          like(k: string, p: string) {
            const re = new RegExp(
              `^${p.replace(/\\(.)|([%_])|([^%_\\])/g, (_, esc, wild, ch) => (esc ? esc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : wild === "%" ? ".*" : wild === "_" ? "." : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))}$`,
            );
            data = data.filter((r) => re.test(String(r[k])));
            return chain;
          },
          in(k: string, v: unknown[]) {
            data = data.filter((r) => v.includes(r[k]));
            return chain;
          },
          order: () => chain,
          range: (from: number, to: number) => {
            data = data.slice(from, to + 1);
            return chain;
          },
          then: (resolve: (r: unknown) => unknown) =>
            Promise.resolve({ data, error: null }).then(resolve),
        };
        return chain;
      },
    } as unknown as Db,
  };
}

it("loads one category's rows for the period with the clean name, the spending sign and linked money", async () => {
  const { db } = fakeDb();
  const detail = await loadSpendingDetail(db, "2026-10", "Shopping");
  // "Shopping_cart" matches the LIKE pattern only if _ were a wildcard; it is escaped, and inGroup drops look-alikes anyway
  expect(detail.rows.map((r) => [r.entry_id, r.memo, r.amount_cents, r.category])).toEqual([
    ["e1", "Apple Store", -5000, "Shopping:Electronics"],
    ["e2", "Target", -2000, "Shopping"],
    ["e3", "Apple refund", 1000, "Shopping:Electronics"],
  ]);
  expect(detail.rows[0]).toMatchObject({ note: "Laptop", accounts: { name: "Card" } });
  expect(detail.moneyBack).toEqual([expect.objectContaining({ id: "t3", refund_of: "t1" })]);
  expect(detail.paysBack).toEqual({ t1: "APPLE STORE #12" });
});

it("follows the account and gross filters of the totals", async () => {
  expect(
    (await loadSpendingDetail(fakeDb().db, "2026-10", "Shopping", "a")).rows.map((r) => r.entry_id),
  ).toEqual(["e1", "e3"]);
  expect(
    (await loadSpendingDetail(fakeDb().db, "2026-10", "Shopping", "", true)).rows.map(
      (r) => r.entry_id,
    ),
  ).toEqual(["e1", "e2"]);
  expect((await loadSpendingDetail(fakeDb().db, "2026", "Shopping")).rows).toHaveLength(3); // t5 has no ledger row in the fake
});

it("opens the net-negative groups with their offsetting charges and respects the account and basis", async () => {
  const fixture = entries.map((row) => (row.id === "t3" ? { ...row, spent_cents: -8000 } : row));
  const detail = await loadSpendingDetail(fakeDb(fixture).db, "2026-10", CREDITS_SELECTION.group);
  expect(detail.rows.map((row) => row.entry_id)).toEqual(["e1", "e2", "e3"]);
  expect(detail.rows.reduce((sum, row) => sum + row.amount_cents, 0)).toBe(1000);
  expect((await loadSpendingDetail(fakeDb(fixture).db, "2026-10", "", "b")).rows).toEqual([]);
  expect((await loadSpendingDetail(fakeDb(fixture).db, "2026-10", "", "", true)).rows).toEqual([]);
});

it("totals a subcategory with its descendants, like the rows it shows", () => {
  const subs = [
    { category: "Food", spent_cents: 100 },
    { category: "Food:Dining", spent_cents: 1000 },
    { category: "Food:Dining:Coffee", spent_cents: 500 },
  ];
  expect(selectionTotal(subs, { category: "Food:Dining", exact: false })).toBe(1500);
  expect(selectionTotal(subs, { category: "Food", exact: false })).toBe(1600);
  expect(selectionTotal(subs, { category: "Food", exact: true })).toBe(100);
  expect(selectionTotal(subs, { category: "Food:Groceries", exact: false })).toBeUndefined();
});

it("combines a shared purchase and its adjustment without changing the net total or editable source", async () => {
  const { combineSharedRows } = await import("./spending-detail");
  const row = {
    id: "purchase",
    entry_id: "purchase",
    entry_kind: "transaction",
    date: "2026-06-02",
    memo: "Hotel",
    note: null,
    category: "Travel:Hotel",
    source_category: "Travel:Hotel",
    amount_cents: -40000,
    accounts: { name: "Paid by others" },
  };
  const source = [
    row,
    {
      ...row,
      entry_id: "share",
      entry_kind: "external_share",
      refund_of: "purchase",
      amount_cents: 15000,
    },
  ];
  const result = combineSharedRows(source);
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({
    amount_cents: -25000,
    shared_total_cents: 40000,
    shared_others_cents: 15000,
    source_category: "Travel:Hotel",
  });
  expect(result.reduce((s, r) => s + r.amount_cents, 0)).toBe(
    source.reduce((s, r) => s + r.amount_cents, 0),
  );
  expect(combineSharedRows([row])).toEqual([row]); // gross mode has no adjustment
  expect(combineSharedRows([source[1]])).toEqual([source[1]]); // preserve an unmatched entry
});

it("retains the stored category even when Spending supplies a fallback label", async () => {
  const e = entries[1],
    oldCategory = e.category;
  e.category = "Uncategorized";
  // The fixture’s actual transaction category is Shopping. It remains the edit baseline.
  try {
    const detail = await loadSpendingDetail(fakeDb().db, "2026-10", "Uncategorized");
    expect(detail.rows[0]).toMatchObject({
      category: "Uncategorized",
      source_category: "Shopping",
    });
  } finally {
    e.category = oldCategory;
  }
});

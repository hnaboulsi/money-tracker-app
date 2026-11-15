import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  calls: [] as { table: string; count: boolean }[],
}));
vi.mock("next/link", () => ({
  default: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/components/auto-form", () => ({ AutoForm: () => null }));
vi.mock("@/components/categories", () => ({ Categories: () => null }));
vi.mock("@/components/ledger-search", () => ({
  AddShortcut: () => null,
  LedgerSearch: () => null,
}));
vi.mock("@/components/transaction-rows", () => ({
  TransactionRows: ({ rows }: { rows: { memo: string }[] }) => (
    <div>{rows.map((r) => r.memo).join(",")}</div>
  ),
}));
vi.mock("@/lib/ledger-rows", async (orig) => ({
  ...(await orig<typeof import("@/lib/ledger-rows")>()),
  linkedMoney: async () => ({ moneyBack: [], paysBack: {} }),
}));
vi.mock("@/lib/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase")>()),
  accountBalances: async () => [
    {
      id: "a0000000-0000-4000-8000-000000000001",
      name: "Bank",
      kind: "checking",
      balance_cents: 100,
      hidden: false,
    },
  ],
  db: async () => ({
    from: (table: string) => {
      let rows =
        table === "accounts"
          ? [
              { id: "a0000000-0000-4000-8000-000000000001", kind: "checking", hidden: false },
              { id: "b", kind: "credit", hidden: false },
            ]
          : state.rows.filter((r) => table !== "uncategorized_transactions" || !r.category);
      let head = false;
      const query = {
        select: (_: string, opts?: { head?: boolean; count?: string }) => {
          head = !!opts?.head;
          state.calls.push({ table, count: !!opts?.count });
          return query;
        },
        eq: (key: string, value: unknown) => {
          rows = rows.filter((r) => r[key] === value);
          return query;
        },
        in: (key: string, values: unknown[]) => {
          rows = rows.filter((r) => values.includes(r[key]));
          return query;
        },
        neq: (key: string, value: unknown) => {
          rows = rows.filter((r) => r[key] !== value);
          return query;
        },
        contains: (key: string, values: string[]) => {
          rows = rows.filter((r) => values.every((v) => (r[key] as string[]).includes(v)));
          return query;
        },
        order: () => query,
        range: (from: number, to: number) => {
          rows = rows.slice(from, to + 1);
          return query;
        },
        then: (resolve: (r: unknown) => unknown) =>
          Promise.resolve({ data: head ? null : rows, count: rows.length, error: null }).then(
            resolve,
          ),
      };
      return query;
    },
  }),
}));
import Transactions from "./page";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import nextConfig from "../../next.config";
const render = async (params: Record<string, string> = {}) =>
  renderToStaticMarkup(
    await Transactions({
      searchParams: Promise.resolve({ account: "a0000000-0000-4000-8000-000000000001", ...params }),
    } as never),
  );
beforeEach(() => {
  state.calls = [];
  state.rows = [
    {
      id: "1",
      account_id: "a0000000-0000-4000-8000-000000000001",
      memo: "Purchase",
      category: null,
      tags: ["flagged"],
    },
    { id: "2", account_id: "b", memo: "Other account", category: null, tags: [] },
  ];
});
it("hides the switch when the scoped queue empties and brings it back when a row needs a category", async () => {
  const html = await render({ view: "uncategorized" });
  expect(html).toContain("Uncategorized (1)");
  expect(html).toContain("Purchase");
  expect(html).not.toContain("Other account");
  state.rows[0].category = "Food";
  const all = await render();
  expect(all).not.toContain('aria-label="Transaction filters"');
  expect(all).toContain("Purchase");
  expect(state.rows[0].tags).toEqual(["flagged"]);
  state.rows[0].category = null;
  expect(await render()).toContain("Uncategorized (1)");
});
it("returns to All with the current filters after the last item is categorized", async () => {
  const filters = { q: "tag:flagged", transfers: "1" };
  expect(await render({ ...filters, view: "uncategorized" })).toContain("Uncategorized (1)");
  state.rows[0].category = "Food";
  await expect(render({ ...filters, view: "uncategorized", page: "2" })).rejects.toThrow(
    "REDIRECT:/?q=tag%3Aflagged&account=a0000000-0000-4000-8000-000000000001&transfers=1",
  );
  await expect(
    render({ ...filters, account: "", group: "checking", view: "uncategorized" }),
  ).rejects.toThrow("REDIRECT:/?q=tag%3Aflagged&group=checking&transfers=1");
});
it("only counts Uncategorized and searches tags without a new review view", async () => {
  expect(await render({ q: "tag:flagged" })).toContain("Purchase");
  expect(state.calls.filter((c) => c.count)).toEqual([
    { table: "uncategorized_transactions", count: true },
  ]);
});
it("returns to an available page after its last row is categorized", async () => {
  await expect(render({ view: "uncategorized", page: "1" })).rejects.toThrow(/REDIRECT:.*page=0/);
});
it("redirects retired review and monthly URLs without losing account or month", async () => {
  await expect(render({ view: "review" })).rejects.toThrow(
    /REDIRECT:.*account=a0000000-0000-4000-8000-000000000001.*view=uncategorized/,
  );
  const review = await unstable_getResponseFromNextConfig({
    url: "https://example.test/review?account=a&view=review",
    nextConfig,
  });
  const reviewLocation = new URL(review.headers.get("location")!);
  expect(reviewLocation.pathname).toBe("/");
  expect(Object.fromEntries(reviewLocation.searchParams)).toEqual({
    account: "a",
    view: "uncategorized",
  });
  const monthly = await unstable_getResponseFromNextConfig({
    url: "https://example.test/monthly?month=2026-09",
    nextConfig,
  });
  expect(monthly.headers.get("location")).toBe("https://example.test/spending?month=2026-09");
});

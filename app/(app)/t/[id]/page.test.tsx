// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { prerender } from "react-dom/static";

const ID = "a0000000-0000-4000-8000-000000000010";
const rec = vi.hoisted(() => ({
  calls: [] as [string, string, unknown[]][],
  purchases: [] as unknown[],
  links: [] as unknown[],
}));
vi.mock("@/app/actions", () =>
  Object.fromEntries(
    [
      "trackExpected",
      "addIou",
      "deleteIou",
      "deleteTxn",
      "linkCreditPurchase",
      "linkPurchase",
      "recordRepayment",
      "setTripTransaction",
      "undoMatch",
      "unlinkPurchase",
    ].map((k) => [k, vi.fn()]),
  ),
);
vi.mock("@/components/categories", () => ({ Categories: () => null }));
vi.mock("@/components/followups", () => ({ Followups: () => null }));
vi.mock("@/components/transaction-editor", () => ({ TransactionEditor: () => null }));
vi.mock("@/lib/category-split-store", () => ({ loadCategorySplits: async () => ({}) }));
vi.mock("@/lib/reimburse", () => ({
  allocate: () => [],
  loadBreakdown: async () => null,
  openFor: async () => [],
  suggestPerson: () => "",
}));
vi.mock("@/lib/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase")>()),
  db: async () => ({
    from(table: string) {
      const q: Record<string, unknown> = new Proxy(
        {},
        {
          get: (_t, name: string) =>
            name === "then"
              ? (ok: (v: unknown) => unknown) =>
                  Promise.resolve({
                    data:
                      table === "transactions"
                        ? rec.purchases
                        : table === "reimbursement_links"
                          ? rec.links
                          : [],
                    error: null,
                  }).then(ok)
              : name === "maybeSingle"
                ? async () => ({
                    data: {
                      id: ID,
                      date: "2026-04-15",
                      memo: "Zelle from Maya",
                      display_name: "Zelle from Maya",
                      amount_cents: 2500,
                      account_id: "acct",
                      spending_type: "auto",
                      ious: [],
                    },
                    error: null,
                  })
                : (...args: unknown[]) => {
                    rec.calls.push([table, name, args]);
                    return q;
                  },
        },
      );
      return q;
    },
  }),
}));
import Txn from "./page";

const purchase = (id: string, memo: string) => ({
  id,
  date: "2026-04-05",
  memo,
  description: memo,
  account_id: "acct",
  amount_cents: -2500,
  accounts: { name: "Card" },
});
const render = async () => {
  const { prelude } = await prerender(
    await Txn({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve({}) } as never),
  );
  return new DOMParser().parseFromString(await new Response(prelude).text(), "text/html");
};
beforeEach(() => {
  rec.calls.length = 0;
  rec.links = [];
});

it("suggests only live, unlinked purchases and preselects one only when its merchant matches", async () => {
  rec.purchases = [purchase("p1", "Hardware store")];
  let doc = await render();
  const filters = rec.calls.filter(([t]) => t === "transactions").map(([, n, a]) => [n, ...a]);
  expect(filters).toContainEqual(["eq", "stale", false]);
  expect(filters).toContainEqual(["is", "refund_of", null]);
  expect(doc.querySelector('input[name="purchase"][value="p1"]')).not.toBeNull();
  expect(doc.querySelector('input[name="purchase"][checked]')).toBeNull();
  rec.purchases = [purchase("p1", "Hardware store"), purchase("p2", "Maya dinner")];
  doc = await render();
  expect(doc.querySelector('input[name="purchase"][checked]')?.getAttribute("value")).toBe("p2");
});

it("shows what a deposit pays back instead of offering links the database would refuse", async () => {
  rec.purchases = [purchase("p1", "Hardware store")];
  rec.links = [
    {
      purchase_id: "p9",
      amount_cents: 1000,
      transactions: { date: "2026-04-05", memo: "Subscription", accounts: { name: "Card" } },
    },
  ];
  const doc = await render(),
    text = doc.body.textContent;
  expect(doc.querySelector('a[href="/t/p9"]')?.textContent).toContain("$10.00");
  expect(text).toContain("$15.00 of this deposit counts as income");
  expect(text).not.toContain("Repayment from a person");
  expect(text).not.toContain("Link to purchase");
});

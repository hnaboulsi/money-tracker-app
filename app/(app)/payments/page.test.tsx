// @vitest-environment jsdom
import { it, expect, vi } from "vitest";
import { prerender } from "react-dom/static";

// Reveal editor states to verify evidence IDs; shared lazy mounting has separate interaction tests.
vi.mock("@/components/disclosure", () => ({
  LazyDetails: ({ summary, children }: { summary: React.ReactNode; children: React.ReactNode }) => (
    <details>
      <summary>{summary}</summary>
      {children}
    </details>
  ),
  EditPanel: ({ children, form }: { children: React.ReactNode; form: React.ReactNode }) => (
    <>
      {children}
      {form}
    </>
  ),
  AddPanel: ({ label, children }: { label: string; children: React.ReactNode }) => (
    <>
      <button>{label}</button>
      {children}
    </>
  ),
  OverflowMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/app/actions", () =>
  Object.fromEntries(
    ["saveCardStatement", "saveCardPayment", "deleteCardPayment", "deleteCardStatement"].map(
      (k) => [k, vi.fn()],
    ),
  ),
);
const state = vi.hoisted(() => ({ current: [] as unknown[], calls: [] as unknown[][] }));
vi.mock("@/lib/payments", async (orig) => ({
  ...(await orig<typeof import("@/lib/payments")>()),
  paymentWorkflow: async () => ({
    current: state.current,
    unresolved: [],
    upcoming: [],
    missing: [],
    history: [
      {
        id: "old-statement",
        account_id: "card",
        account_name: "Test Card",
        closes_on: "2026-01-01",
        due_on: "2026-01-25",
        balance_cents: 10000,
        paid_cents: 10000,
        scheduled_cents: 0,
        planned_cents: 0,
        autopay: "full",
        memo: "",
        latest: false,
      },
    ],
  }),
}));
vi.mock("@/lib/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase")>()),
  all: async (f: (from: number, to: number) => Promise<{ data: unknown[] }>) =>
    (await f(0, 999)).data,
  db: async () => ({
    from(table: string) {
      const rows =
        table === "accounts"
          ? [{ id: "card", name: "Test Card" }]
          : [
              {
                id: "payment",
                statement_id: "old-statement",
                amount_cents: 10000,
                scheduled_on: "2026-01-05",
                scheduled: true,
                funding_account_id: "bank",
                card_transaction_id: "receipt",
                bank_transaction_id: "debit",
                memo: "Paid",
                transactions: { memo: "Payment" },
              },
            ];
      const rec =
        (name: string) =>
        (...args: unknown[]) => {
          state.calls.push([table, name, ...args]);
          return q;
        };
      const q = {
        select: () => q,
        eq: rec("eq"),
        is: rec("is"),
        order: () => q,
        range: () => q,
        in: () => q,
        gt: () => q,
        gte: () => q,
        limit: () => q,
        then: (resolve: (x: unknown) => void) =>
          Promise.resolve({ data: rows, error: null }).then(resolve),
      };
      return q;
    },
  }),
}));
import { cardStatements } from "@/components/card-statements";

it("exposes paid statement and payment editors while preserving evidence IDs", async () => {
  const { prelude } = await prerender((await cardStatements()).management);
  const doc = new DOMParser().parseFromString(await new Response(prelude).text(), "text/html");
  const statement = [...doc.querySelectorAll("form")].find(
    (f) =>
      f.querySelector('input[name="id"][value="old-statement"]') &&
      f.querySelector('input[name="balance"]'),
  );
  expect(statement?.querySelector('input[name="balance"]')?.getAttribute("value")).toBe("100.00");
  expect(statement?.textContent).toContain("Save changes");
  const payment = [...doc.querySelectorAll("form")].find(
    (f) =>
      f.querySelector('input[name="id"][value="payment"]') &&
      f.querySelector('input[name="amount"]'),
  );
  expect(payment?.querySelector('input[name="card_transaction_id"]')?.getAttribute("value")).toBe(
    "receipt",
  );
  expect(payment?.querySelector('input[name="bank_transaction_id"]')?.getAttribute("value")).toBe(
    "debit",
  );
  expect(payment?.querySelector('input[name="funding_account_id"]')?.getAttribute("value")).toBe(
    "bank",
  );
  expect(payment?.textContent).toContain("Save changes");
});

it("offers only live, unlinked card credits as payments to link", async () => {
  state.current = [
    {
      id: "open-statement",
      account_id: "card",
      account_name: "Test Card",
      closes_on: "2026-11-01",
      due_on: "2026-11-25",
      balance_cents: 10000,
      paid_cents: 0,
      scheduled_cents: 0,
      planned_cents: 0,
      autopay: "off",
      memo: "",
      latest: true,
    },
  ];
  await cardStatements();
  const filters = state.calls.filter(([t]) => t === "transactions").map((c) => c.slice(1));
  expect(filters).toContainEqual(["eq", "stale", false]);
  expect(filters).toContainEqual(["is", "refund_of", null]);
  state.current = [];
});

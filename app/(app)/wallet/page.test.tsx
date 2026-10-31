// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { prerender } from "react-dom/static";
const reveal = vi.hoisted(() => ({ expanded: false }));
// Reveal every editor state only for field/evidence assertions. Actual lazy mounting is tested in disclosure.test.tsx.
vi.mock("@/components/disclosure", () => ({
  LazyDetails: ({ summary, children }: { summary: React.ReactNode; children: React.ReactNode }) => (
    <details>
      <summary>{summary}</summary>
      {reveal.expanded && children}
    </details>
  ),
  EditPanel: ({
    children,
    form,
    actions,
  }: {
    children: React.ReactNode;
    form: React.ReactNode;
    actions?: React.ReactNode;
  }) => (
    <>
      {children}
      {reveal.expanded && form}
      {actions}
    </>
  ),
  AddPanel: ({ label, children }: { label: string; children: React.ReactNode }) => (
    <>
      <button>{label}</button>
      {reveal.expanded && children}
    </>
  ),
  OverflowMenu: ({ children }: { children: React.ReactNode }) => <>{reveal.expanded && children}</>,
}));
vi.mock("@/app/actions", () =>
  Object.fromEntries(
    [
      "addBenefitUse",
      "addCreditUse",
      "editBenefitUse",
      "editCreditUse",
      "deleteCreditUse",
      "deleteTravelCredit",
      "removeRecord",
      "saveBenefit",
      "saveTravelCredit",
    ].map((k) => [k, vi.fn()]),
  ),
);
vi.mock("@/lib/money", async (orig) => ({
  ...(await orig<typeof import("@/lib/money")>()),
  today: () => "2026-06-20",
}));
const c = (
  id: string,
  issuer: string,
  name: string,
  kind: string,
  amount_cents: number,
  remaining_cents: number,
  expires_on: string | null,
) => ({
  id,
  issuer,
  name,
  kind,
  type: "travel",
  amount_cents,
  used_cents: amount_cents - remaining_cents,
  remaining_cents,
  expires_on,
  owner: "Me",
  cost_cents: null,
  from_flight_id: null,
  transaction_id: null,
  trip_id: null,
  restrictions: "",
  memo: "",
  document: "",
  issued_on: null,
  created_at: "",
});
// usable credits, a used-up history, and expired credits (by status and by date)
const rows: Record<string, unknown[]> = {
  travel_credit_status: [
    c(
      "annual",
      "Example Travel Portal",
      "Annual travel credit",
      "restored",
      25000,
      4500,
      "2027-02-10",
    ),
    {
      ...c("match", "Example Travel Portal", "Price-match credit", "price_match", 1200, 1200, null),
      expiry_status: "no_expiration",
    },
    c("united", "United", "eCredit from ABC123", "cancellation", 12000, 12000, "2027-04-20"),
    {
      ...c("alaska", "Alaska", "Flight credit from XYZ789", "cancellation", 16000, 2100, null),
      expiry_status: "expired",
    },
    c("past", "British Airways", "", "cancellation", 3300, 3300, "2024-01-31"),
    c("used-a", "Alaska", "", "purchased", 8000, 0, null),
    c("used-b", "Example Travel Portal", "", "other", 15000, 0, null),
    {
      ...c("gift", "Example Shop", "Gift card", "purchased", 9000, 9000, null),
      type: "gift_card",
      transaction_id: "purchase",
    },
  ],
  transactions: [{ id: "purchase", date: "2026-06-01", memo: "Example Shop", amount_cents: -9000 }],
  travel_credit_uses: [
    {
      id: "gift-use",
      credit_id: "gift",
      amount_cents: 500,
      used_on: "2026-06-01",
      memo: "Example",
      trip_id: null,
      flight_id: null,
      transaction_id: null,
      created_at: "2026-06-01",
    },
  ],
  card_credits: [
    {
      id: "benefit",
      card_id: "card",
      name: "Example benefit",
      amount_cents: 1000,
      period: "monthly",
      resets: "calendar",
      memo: "",
      cards: { name: "Example card", open_date: null, closed_on: null },
    },
  ],
  credit_uses: [
    { id: "benefit-use", credit_id: "benefit", amount_cents: 1000, date: "2026-06-01" },
    {
      id: "reconciled-use",
      credit_id: "benefit",
      amount_cents: 500,
      date: "2026-04-01",
      transaction_id: "receipt-transaction",
    },
    ...Array.from({ length: 12 }, (_, i) => ({
      id: `old-${i}`,
      credit_id: "benefit",
      amount_cents: 100,
      date: "2026-05-01",
    })),
  ],
  followup_receipt_links: [{ credit_use_id: "reconciled-use" }],
};
vi.mock("@/lib/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase")>()),
  db: async () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        order: () => q,
        is: () => q,
        in: () => q,
        not: () => q,
        range: () => q,
        then: (r: (x: unknown) => unknown) =>
          Promise.resolve({ data: rows[table] ?? [], error: null }).then(r),
      };
      return q;
    },
  }),
}));
import Wallet from "./page";

it("shows usable issuer groups while keeping history and all forms unmounted", async () => {
  reveal.expanded = false;
  const { prelude } = await prerender(
    await Wallet({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }),
  );
  const html = (await new Response(prelude).text()).replace(/<!-- -->/g, "");
  expect(html).toContain("$267.00");
  expect(html).toContain("$57.00");
  expect(html).toContain("2 credits · earliest expires Feb 10, 2027");
  expect(html).not.toContain("Next expiry");
  expect(html).not.toContain("$165.00 expiring");
  expect(html).toContain("$54.00 lost to expiry");
  expect(html).toContain("Used credits and history");
  expect(html).not.toContain("<form");
  expect(html).not.toContain("Extra spent");
  expect(html).not.toContain("British Airways");
  expect(html).not.toContain("ABC123");
});
it("warns only about credits expiring on the next date, combining credits on that date", async () => {
  reveal.expanded = false;
  const original = rows.travel_credit_status;
  rows.travel_credit_status = [
    c("near-a", "A", "", "goodwill", 2500, 2500, "2026-07-05"),
    c("near-b", "B", "", "goodwill", 500, 500, "2026-07-05"),
    c("later", "C", "", "goodwill", 10000, 10000, "2027-12-31"),
    { ...c("never", "D", "", "purchased", 5000, 5000, null), expiry_status: "no_expiration" },
  ];
  try {
    const { prelude } = await prerender(
      await Wallet({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }),
    );
    const html = (await new Response(prelude).text()).replace(/<!-- -->/g, "");
    expect(html).toContain("Next expiry: $30.00 · Jul 5, 2026");
    expect(html).not.toContain("Next expiry: $130.00");
  } finally {
    rows.travel_credit_status = original;
  }
});
it("retains credit/benefit editor values and receipt protection when those panels are opened", async () => {
  reveal.expanded = true;
  const { prelude } = await prerender(
    await Wallet({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }),
  );
  const doc = new DOMParser().parseFromString(await new Response(prelude).text(), "text/html");
  const form = (id: string) =>
    [...doc.querySelectorAll("form")].find(
      (f) =>
        f.querySelector(`input[name="id"][value="${id}"]`) &&
        f.querySelector('input[name="amount"]'),
    );
  expect(doc.querySelector('input[name="credit_id"][value="gift"]')).not.toBeNull();
  expect(form("gift-use")?.querySelector('input[name="amount"]')?.getAttribute("value")).toBe(
    "5.00",
  );
  expect(form("gift-use")?.textContent).toContain("Save changes");
  expect(form("benefit-use")).not.toBeNull();
  expect(form("old-11")).not.toBeNull();
  expect(form("reconciled-use")).toBeUndefined();
  expect(doc.body.textContent).toContain("Unlink it under Expected refunds");
  expect(doc.querySelector('input[name="credit_id"][value="match"]')).not.toBeNull();
});
it("offers a spending category on a credit use only for gift cards and store credit, which Spending counts", async () => {
  reveal.expanded = true;
  const original = rows.travel_credit_uses;
  rows.travel_credit_uses = [
    ...original,
    {
      id: "travel-use",
      credit_id: "annual",
      amount_cents: 2000,
      used_on: "2026-06-02",
      memo: "Hotel",
      trip_id: null,
      flight_id: null,
      transaction_id: null,
      created_at: "2026-06-02",
    },
  ];
  try {
    const { prelude } = await prerender(
      await Wallet({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }),
    );
    const doc = new DOMParser().parseFromString(await new Response(prelude).text(), "text/html");
    const form = (id: string) =>
      [...doc.querySelectorAll("form")].find(
        (f) =>
          f.querySelector(`input[name="id"][value="${id}"]`) &&
          f.querySelector('input[name="amount"]'),
      );
    expect(form("gift-use")?.querySelector('[name="expense_category"]')).not.toBeNull();
    expect(form("travel-use")).not.toBeUndefined();
    expect(form("travel-use")?.querySelector('[name="expense_category"]')).toBeNull();
  } finally {
    rows.travel_credit_uses = original;
  }
});

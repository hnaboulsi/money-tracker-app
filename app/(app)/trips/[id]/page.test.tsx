import { expect, it, vi } from "vitest";
import { prerender } from "react-dom/static";
vi.mock("@/components/disclosure", () => ({
  AddPanel: ({ label }: { label: string }) => <button>{label}</button>,
  LazyDetails: ({ summary, children }: { summary: React.ReactNode; children: React.ReactNode }) => (
    <details>
      <summary>{summary}</summary>
      {children}
    </details>
  ),
}));
vi.mock("@/app/actions", () =>
  Object.fromEntries(
    ["removeRecord", "saveTrip", "saveTripItem", "setFlightTrip", "setTripTransaction"].map((k) => [
      k,
      vi.fn(),
    ]),
  ),
);
vi.mock("../../points/flights-ledger", () => ({
  dollars: (n?: number) => (n == null ? "" : String(n / 100)),
}));
const trip = {
  id: "a0000000-0000-4000-8000-000000000070",
  name: "Test trip",
  destination: "Test",
  starts_on: "2026-05-01",
  ends_on: null,
  cancelled: false,
  memo: "",
  transaction_ids: ["hold"],
};
const hold = {
  id: "hold",
  date: "2026-04-10",
  memo: "Hotel hold",
  amount_cents: -40000,
  refund_of: null,
  refund_kind: null,
  stale: false,
  pending: true,
  note: "Deposit for the cabin",
  accounts: { name: "Travel Card" },
};
vi.mock("@/lib/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase")>()),
  db: async () => ({
    from: (table: string) => {
      const q = {
        range: () => q,
        select: () => q,
        eq: () => q,
        order: () => q,
        is: () => q,
        in: () => q,
        or: () => q,
        limit: () => q,
        gte: () => q,
        lte: () => q,
        lt: () => q,
        gt: () => q,
        neq: () => q,
        maybeSingle: async () => ({ data: trip, error: null }),
        then: (r: (x: unknown) => unknown) =>
          Promise.resolve({ data: table === "transactions" ? [hold] : [], error: null }).then(r),
      };
      return q;
    },
  }),
}));
import TripPage from "./page";
it("keeps the pending charge visible, excludes it from paid cash, and does not call it missing", async () => {
  const { prelude } = await prerender(
    await TripPage({
      params: Promise.resolve({ id: "a0000000-0000-4000-8000-000000000070" }),
      searchParams: Promise.resolve({}),
    }),
  );
  const html = (await new Response(prelude).text()).replace(/<!-- -->/g, "");
  expect(html).toContain("Hotel hold");
  expect(html).toContain("· Pending");
  expect(html).toContain("Travel Card · Deposit for the cabin");
  expect(html).toContain("1 pending linked transaction is excluded until posted.");
  const totals = html.slice(html.indexOf("What this trip cost"));
  expect(totals).toContain("$0.00");
  expect(totals).not.toContain("$400.00");
  expect(totals).not.toContain("dropped by the bank");
});

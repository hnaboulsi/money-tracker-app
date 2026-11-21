import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("@/lib/money", async (orig) => ({
  ...(await orig<typeof import("@/lib/money")>()),
  today: () => "2026-06-10",
}));
vi.mock("@/lib/cards", () => ({
  loadCards: async () => ({
    cards: [
      {
        id: "c",
        name: "Everyday Card",
        color: "",
        closed_on: null,
        open_date: "2024-06-10",
        annual_fee_cents: 9500,
        fee_date: "2024-06-10",
        account_id: null,
        value: { net_cost_cents: 0, credits_cents: 0, spent_cents: null, fee_missing_cents: 0 },
      },
    ],
  }),
}));
vi.mock("@/lib/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase")>()),
  db: async () => ({
    from: () => ({ select: () => ({ order: () => Promise.resolve({ data: [], error: null }) }) }),
  }),
}));
vi.mock("@/components/card-statements", () => ({
  cardStatements: async () => ({ current: null, other: null }),
}));
vi.mock("@/components/disclosure", () => ({
  AddPanel: () => null,
  EditPanel: () => null,
  OverflowMenu: () => null,
  LazyDetails: ({ summary }: { summary: React.ReactNode }) => <div>{summary}</div>,
}));
vi.mock("@/components/auto-form", () => ({ AutoForm: () => null }));
vi.mock("@/components/form", () => ({ Form: () => null }));
vi.mock("@/components/card-color", () => ({ CardColor: () => null }));
vi.mock("@/app/actions", () => ({ saveCard: () => null, removeRecord: () => null }));
import Cards from "./page";

it("shows the renewal as today on the fee's due day", async () => {
  const html = renderToStaticMarkup(await Cards({ searchParams: Promise.resolve({}) } as never));
  expect(html).toContain("renews Jun 10, 2026");
});

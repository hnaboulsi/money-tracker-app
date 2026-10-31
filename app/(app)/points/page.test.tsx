// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { prerender } from "react-dom/static";
import fs from "node:fs";
vi.mock("@/app/actions", () =>
  Object.fromEntries(
    ["saveProgram", "removeRecord", "saveFlight", "deleteFlight", "setFlightTrip"].map((k) => [
      k,
      vi.fn(),
    ]),
  ),
);
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode; href?: unknown }) => (
    <a {...(props as object)}>{children}</a>
  ),
}));
const programs = Array.from({ length: 20 }, (_, i) => ({
  id: `p${i}`,
  name: `Program ${i}`,
  balance: 1000 + i,
  balance_updated_at: "2026-03-01T12:00:00Z",
  expires_on: null,
  memo: "",
}));
const flights = Array.from({ length: 40 }, (_, i) => ({
  id: `f${i}`,
  date: "2026-02-12",
  status: "flown",
  route: "DEN-AUS-DEN",
  airlines: "United",
  program: "Program 1",
  points: 12000,
  cash_cents: 9000,
  extras_cents: 0,
  refunded_cents: 0,
  fare_cents: 14000,
  my_cost_cents: null,
  cabin: "economy",
  passengers: "Me",
  refs: "ABC123",
  rebooked_from: null,
  trip_id: null,
  kind: "flight",
  needs_review: false,
  memo: "One note",
  credits_used: "",
  transaction_ids: [],
}));
vi.mock("@/lib/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase")>()),
  db: async () => ({
    from(table: string) {
      const rows =
        table === "points_programs"
          ? programs
          : table === "flights"
            ? flights
            : table === "trips"
              ? Array.from({ length: 10 }, (_, i) => ({
                  id: `t${i}`,
                  name: `Trip ${i}`,
                  starts_on: "2026-02-12",
                }))
              : [];
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        range: () => q,
        then: (ok: (r: unknown) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(ok),
      };
      return q;
    },
  }),
}));
import Points from "./page";
test("Points mounts no collapsed flight/program forms or dropdown options", async () => {
  const { prelude } = await prerender(
    await Points({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }),
  );
  const doc = new DOMParser().parseFromString(await new Response(prelude).text(), "text/html");
  const result = {
    fixture: { programs: 20, flights: 40, trips: 10 },
    nodes: doc.body.querySelectorAll("*").length,
    forms: doc.querySelectorAll("form").length,
    options: doc.querySelectorAll("option").length,
  };
  if (process.env.DOM_REPORT_PATH)
    fs.writeFileSync(process.env.DOM_REPORT_PATH, JSON.stringify(result));
  expect(result.forms).toBe(0);
  expect(result.options).toBe(0);
  expect(result.nodes).toBeLessThan(1000);
});

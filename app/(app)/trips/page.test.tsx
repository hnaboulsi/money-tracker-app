import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const tripsData = [
  {
    id: "1",
    name: "Trip A",
    destination: "Austin",
    starts_on: "2026-12-01",
    ends_on: "2026-12-10",
    cancelled: false,
    transaction_ids: [],
  },
  {
    id: "2",
    name: "Trip B",
    destination: "",
    starts_on: null,
    ends_on: null,
    cancelled: false,
    transaction_ids: [],
  },
  {
    id: "3",
    name: "Trip C",
    destination: "Chicago",
    starts_on: "2026-01-01",
    ends_on: "2026-01-05",
    cancelled: false,
    transaction_ids: [],
  },
  {
    id: "4",
    name: "Trip D",
    destination: "Miami",
    starts_on: "2026-05-01",
    ends_on: "2026-05-10",
    cancelled: true,
    transaction_ids: [],
  },
];

vi.mock("@/lib/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/supabase")>()),
  all: async () => [],
  db: async () => ({
    from: (table: string) => ({
      select: () => ({
        order: () => ({
          then: (res: (val: { data: unknown; error: null }) => unknown) =>
            Promise.resolve({
              data:
                table === "trips"
                  ? tripsData
                  : table === "flights"
                    ? [{ id: "f1", trip_id: "1", kind: "flight", transaction_ids: [] }]
                    : [{ id: "i1", trip_id: "1", kind: "hotel", transaction_id: null }],
              error: null,
            }).then(res),
        }),
        not: () => ({
          then: (res: (val: { data: unknown; error: null }) => unknown) =>
            Promise.resolve({
              data: [{ id: "f1", trip_id: "1", kind: "flight", transaction_ids: [] }],
              error: null,
            }).then(res),
        }),
        then: (res: (val: { data: unknown; error: null }) => unknown) =>
          Promise.resolve({
            data: [{ id: "i1", trip_id: "1", kind: "hotel", transaction_id: null }],
            error: null,
          }).then(res),
      }),
    }),
  }),
}));

import Trips from "./page";

it("renders Trips page without throwing", async () => {
  const html = renderToStaticMarkup(await Trips());
  expect(html).toContain("Trips");
  expect(html).toContain("Austin");
  expect(html).toContain("Trip B");
  expect(html).toContain("Chicago");
  expect(html).toContain("Cancelled (1)");
});

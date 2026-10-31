import { expect, it, vi } from "vitest";
vi.mock("@/lib/supabase", () => ({ serviceDb: vi.fn(), must: vi.fn() }));
import { GET } from "./route";
it("treats a multibyte token with the same character count as a missing feed", async () => {
  vi.stubEnv("CALENDAR_TOKEN", "sandbox-calendar");
  try {
    const response = await GET(new Request("http://localhost/api/calendar/invalid.ics"), {
      params: Promise.resolve({ file: "é".repeat(16) + ".ics" }),
    });
    expect(response.status).toBe(404);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("lists only credits with usable value, named by their wallet type", async () => {
  const { serviceDb, must } = await import("@/lib/supabase");
  const credits = [
    {
      id: "united",
      issuer: "United",
      type: "travel",
      usable_cents: 2500,
      expires_on: "2027-04-20",
    },
    {
      id: "shop",
      issuer: "Example Shop",
      type: "store_credit",
      usable_cents: 1200,
      expires_on: "2027-08-15",
    },
    // past its date with an unknown status: nominal value left, nothing usable
    {
      id: "past",
      issuer: "British Airways",
      type: "travel",
      usable_cents: 0,
      remaining_cents: 3300,
      expires_on: "2024-01-31",
    },
  ];
  const tables: Record<string, Record<string, unknown>[]> = {
    cards: [],
    points_programs: [],
    travel_credit_status: credits,
  };
  vi.mocked(must).mockImplementation(((r: { data: unknown }) => r.data) as never);
  vi.mocked(serviceDb).mockReturnValue({
    from: (t: string) => {
      let rows = tables[t] ?? [];
      const q = {
        select: () => q,
        is: () => q,
        not: (k: string) => {
          rows = rows.filter((r) => r[k] != null);
          return q;
        },
        gt: (k: string, v: number) => {
          rows = rows.filter((r) => Number(r[k]) > v);
          return q;
        },
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows }).then(ok),
      };
      return q;
    },
  } as never);
  vi.doMock("@/lib/payments", () => ({
    paymentWorkflow: async () => ({ upcoming: [], unresolved: [], current: [] }),
  }));
  vi.resetModules();
  vi.stubEnv("CALENDAR_TOKEN", "sandbox-calendar");
  try {
    const { GET: fresh } = await import("./route");
    const body = await (
      await fresh(new Request("http://localhost/"), {
        params: Promise.resolve({ file: "sandbox-calendar.ics" }),
      })
    ).text();
    expect(body).toContain("SUMMARY:United travel credit expires ($25.00 left)");
    expect(body).toContain("SUMMARY:Example Shop store credit expires ($12.00 left)");
    expect(body).not.toContain("British Airways");
  } finally {
    vi.unstubAllEnvs();
  }
});

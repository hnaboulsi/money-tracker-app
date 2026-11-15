import { expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BiggestPurchases, SpendingHero } from "./spending-hero";
import { PaceChart } from "./pace-chart";
import { categoryChanges, medianCents, spendingPace } from "@/lib/spending-overview";

test("daily comparisons include refunds and omit later prior purchases", () => {
  const current = [{ date: "2026-11-12", spent_cents: 10000, category: "Food:Cafe" }];
  const prior = [
    { date: "2026-10-01", spent_cents: 8000, category: "Food" },
    { date: "2026-10-02", spent_cents: -500, category: "Shopping" },
    { date: "2026-10-30", spent_cents: 12000, category: "Travel" },
  ];
  const pace = spendingPace(current, prior, "2026-11", "2026-10", "2026-11-14");
  const changes = categoryChanges(current, prior, pace);
  expect(changes).toEqual([
    ["Food", 2000],
    ["Shopping", 500],
  ]);
  const html = renderToStaticMarkup(
    <SpendingHero period="2026-11" total={10000} changes={changes} comparison="$25 more">
      <PaceChart complete={false} current={pace.currentSeries} prior={pace.priorSeries} />
    </SpendingHero>,
  );
  expect(html).toContain('role="slider"');
  expect(html).toContain("October <b>$195.00</b> total");
  expect(html).toContain("+$20.00");
});

test("monthly median resists spikes and rounds half cents", () => {
  expect(medianCents([500, 200, 300, 400, 900000])).toBe(400);
  expect(medianCents([-500, 300, 501, 5000])).toBe(401);
  expect(medianCents([])).toBeNull();
});

test("biggest purchases retain transaction links and cleaned names", () => {
  const html = renderToStaticMarkup(
    <BiggestPurchases
      unit="year"
      biggest={[
        {
          id: "a",
          date: "2026-11-12",
          merchant: "Spotify P0A1B2C3D4",
          category: "Entertainment",
          amount_cents: 1000,
        },
      ]}
    />,
  );
  expect(html).toContain('href="/t/a"');
  expect(html).toContain("Spotify");
  expect(html).not.toContain("P0A1B2C3D4");
  expect(renderToStaticMarkup(<BiggestPurchases unit="month" biggest={[]} />)).toContain(
    "No purchases to rank this month.",
  );
});

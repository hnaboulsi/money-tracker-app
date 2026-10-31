import { expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { portfolioHistory } from "@/lib/investments";
import { ValueChart } from "./value-chart";
import { InvestmentChart } from "./investment-chart";

test("an account with only today's value adds no fake jump to the headline change", () => {
  const points = portfolioHistory(
    [{ account_id: "a", date: "2026-11-01", value_cents: 1000 }],
    [
      { id: "a", balance_cents: 1200, balance_date: "2026-11-27" },
      { id: "holdings", balance_cents: 5000, balance_date: "2026-11-27" },
    ],
    "2026-11-27",
  );
  const worth = renderToStaticMarkup(<ValueChart points={points} label="Net worth" />);
  expect(worth).toContain("+$2.00 since");
  const invest = renderToStaticMarkup(
    <InvestmentChart
      points={points}
      asOf="2026-11-27"
      label="Portfolio value"
      transfers={[]}
      coverageFrom={null}
      unrecognized={[]}
    />,
  );
  expect(invest).toContain("+$2.00 · value change");
});

import { expect, test } from "vitest";
import { isCoreReinvestment, postedDate, scopeIssues, simplefinIssues } from "./fetch";

const recommendation =
  "Requested date range exceeds recommended range of 45 days. In the future, this may be capped.";

test("only the exact range recommendation is advisory, including legacy and message shapes", () => {
  expect(
    simplefinIssues({
      errors: [recommendation],
      errlist: [{ code: "warn", message: recommendation }],
    }).every((i) => i.advisory),
  ).toBe(true);
  expect(
    simplefinIssues({
      errors: ["Requested range rejected", recommendation + " Request rejected."],
    }).every((i) => !i.advisory),
  ).toBe(true);
});

test("a bank name inside another word does not scope an error", () => {
  const accounts = [{ id: "a", name: "A", org: { name: "Chase" } }];
  expect(
    scopeIssues(simplefinIssues({ errors: ["Unable to retrieve purchase data"] }), accounts)[0],
  ).toMatchObject({ global: true });
  expect(
    scopeIssues(
      simplefinIssues({ errors: ["Connection to Chase may need attention"] }),
      accounts,
    )[0],
  ).toMatchObject({ global: false, org: "chase" });
});

test("midnight and 04:00 UTC posting stamps keep their bank date", () => {
  expect(postedDate(Date.UTC(2026, 10, 1, 4) / 1000)).toBe("2026-11-01");
  expect(postedDate(Date.UTC(2026, 10, 1, 0) / 1000)).toBe("2026-11-01");
  expect(postedDate(Date.UTC(2026, 10, 1, 4, 13) / 1000)).toBe("2026-10-31");
  expect(postedDate(Date.UTC(2026, 10, 1, 18) / 1000)).toBe("2026-11-01");
});

test("core money-market reinvestments are not money leaving the account", () => {
  expect(isCoreReinvestment("REINVESTMENT EXAMPLE MONEY MARKET (FDRXX) (Cash)")).toBe(true);
  expect(isCoreReinvestment("DIVIDEND RECEIVED EXAMPLE MONEY MARKET (FDRXX) (Cash)")).toBe(false);
  expect(isCoreReinvestment("REINVESTMENT EXAMPLE INDEX FUND (ABCXX) (Cash)")).toBe(false);
});

import { expect, it } from "vitest";
import { linkSuggestions, merchantOverlap, rankPurchases, refundKind } from "./link-suggest";
import type { Db } from "./supabase";

const card = "card",
  bank = "bank";
const credit = {
  id: "c",
  date: "2026-05-14",
  memo: "Platinum Patagonia",
  amount_cents: 4000,
  account_id: card,
};
const jacket = {
  id: "p-may",
  date: "2026-05-12",
  memo: "PATAGONIA OUTLET",
  amount_cents: -6500,
  account_id: card,
};
const coffee = {
  id: "p-coffee",
  date: "2026-05-14",
  memo: "HARBOR COFFEE ROASTERS",
  amount_cents: -4000,
  account_id: card,
};

it("matches merchants through card-credit wording and run-together bank text", () => {
  expect(merchantOverlap(credit, jacket)).toBe(1);
  expect(
    merchantOverlap(
      { ...credit, memo: "Platinum Peak Design" },
      { ...jacket, memo: "PEAKDESIGNCOM BT" },
    ),
  ).toBe(2);
  expect(merchantOverlap(credit, coffee)).toBe(0);
  expect(
    merchantOverlap({ ...credit, memo: "ZELLE FROM THEO" }, { ...jacket, memo: "ZELLE TO MAYA" }),
  ).toBe(0);
});

it("ranks the merchant match above a same-amount stranger, and names the kind", () => {
  expect(rankPurchases(credit, [coffee, jacket]).map((r) => r.p.id)).toEqual(["p-may", "p-coffee"]);
  expect(refundKind(credit, jacket)).toBe("credit");
  expect(refundKind({ ...credit, memo: "PATAGONIA RETURN" }, jacket)).toBe("refund");
  expect(refundKind({ ...credit, account_id: bank }, jacket)).toBe("reimbursement");
});

it("suggests only open purchases with a merchant match", async () => {
  const march = { ...jacket, id: "p-mar", date: "2026-03-09" };
  const tables = {
    purchases: [march, coffee, jacket],
    linked: [{ refund_of: "p-mar", amount_cents: 4000 }],
    reimbursed: [] as { purchase_id: string; amount_cents: number }[],
  };
  const db = {
    from: (table: string) => {
      let linked = false;
      const b: object = new Proxy(
        {},
        {
          get: (_t, name: string) =>
            name === "then"
              ? (ok: (v: unknown) => unknown) =>
                  Promise.resolve({
                    data:
                      table === "reimbursement_links"
                        ? tables.reimbursed
                        : linked
                          ? tables.linked
                          : tables.purchases,
                    error: null,
                  }).then(ok)
              : (...args: unknown[]) => {
                  if (name === "select" && String(args[0]).startsWith("refund_of")) linked = true;
                  return b;
                },
        },
      );
      return b;
    },
  } as unknown as Db;
  expect(
    await linkSuggestions(db, [
      credit,
      { ...credit, id: "nothing", memo: "Platinum Nordstrom" },
      { ...credit, id: "linked", refund_of: "p-may" },
    ]),
  ).toEqual({
    c: {
      purchase_id: "p-may",
      memo: "PATAGONIA OUTLET",
      date: "2026-05-12",
      amount_cents: -6500,
      kind: "credit",
    },
  });
  tables.reimbursed = [{ purchase_id: "p-may", amount_cents: 3000 }];
  expect(await linkSuggestions(db, [credit])).toEqual({});
  tables.reimbursed = [];
  tables.purchases = [march];
  expect(await linkSuggestions(db, [credit])).toEqual({});
});

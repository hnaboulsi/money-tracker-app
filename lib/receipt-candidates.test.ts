import { describe, expect, it } from "vitest";
import { followupCandidates, receiptCandidates } from "./review";
import type { Db } from "./supabase";

type Row = Record<string, unknown>;
// Minimal PostgREST stand-in: applies the filters receiptCandidates uses, including the refund_of `or`.
function fakeDb(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      let rows = tables[table] ?? [];
      const q = {
        select: () => q,
        order: () => q,
        limit: () => q,
        eq(k: string, v: unknown) {
          rows = rows.filter((r) => r[k] === v);
          return q;
        },
        gt(k: string, v: number) {
          rows = rows.filter((r) => Number(r[k]) > v);
          return q;
        },
        gte(k: string, v: string) {
          rows = rows.filter((r) => String(r[k]) >= v);
          return q;
        },
        in(k: string, v: unknown[]) {
          rows = rows.filter((r) => v.includes(r[k]));
          return q;
        },
        is(k: string, v: unknown) {
          rows = rows.filter((r) => r[k] === v);
          return q;
        },
        or(expr: string) {
          const ids = /refund_of\.in\.\(([^)]*)\)/.exec(expr)?.[1].split(",") ?? [];
          rows = rows.filter((r) => r.refund_of == null || ids.includes(String(r.refund_of)));
          return q;
        },
        then(ok: (v: unknown) => unknown) {
          return Promise.resolve({ data: rows, error: null }).then(ok);
        },
      };
      return q;
    },
  } as unknown as Db;
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STORE = uuid(1),
  OTHER = uuid(2),
  RIDE = uuid(3);
const CARD = "card",
  CHECKING = "checking";
const credit = (id: string, patch: Row) => ({
  id,
  date: "2026-06-18",
  memo: "Homestore.com",
  amount_cents: 3200,
  account_id: CARD,
  pending: false,
  stale: false,
  refund_of: null,
  ...patch,
});

describe("refund receipt candidates", () => {
  it("offers a credit the import trigger already linked to the follow-up's purchase", async () => {
    // The credit_autolink trigger sets refund_of on import, so filtering on `refund_of is null` alone would hide it.
    const db = fakeDb({ transactions: [credit("auto", { refund_of: STORE })] });
    const list = await receiptCandidates(db, {
      account_id: CARD,
      date: "2026-06-01",
      purchase_ids: [STORE],
    });
    expect(
      followupCandidates(list, { purchase_id: STORE, purchase_date: "2026-06-01" }).map(
        (c) => c.id,
      ),
    ).toEqual(["auto"]);
  });

  it("keeps credits linked to other purchases, and already reconciled or benefit-use credits, out", async () => {
    const db = fakeDb({
      transactions: [
        credit("free", {}),
        credit("elsewhere", { refund_of: OTHER }),
        credit("reconciled", { refund_of: STORE }),
        credit("benefit", { refund_of: STORE }),
        credit("pending", { pending: true }),
        credit("before", { date: "2026-05-31" }),
        credit("charge", { amount_cents: -100 }),
      ],
      followup_receipt_links: [{ transaction_id: "reconciled" }],
      credit_uses: [{ transaction_id: "benefit" }],
    });
    const list = await receiptCandidates(db, {
      account_id: CARD,
      date: "2026-06-01",
      purchase_ids: [STORE],
    });
    expect(list.map((c) => c.id)).toEqual(["free"]);
  });

  it("shares one account list across follow-ups without leaking one purchase's linked credit into another", async () => {
    const db = fakeDb({
      transactions: [
        credit("for-store", { refund_of: STORE }),
        credit("for-other", { refund_of: OTHER }),
        credit("free", {}),
      ],
    });
    const list = await receiptCandidates(db, {
      account_id: CARD,
      date: "2026-06-01",
      purchase_ids: [STORE, OTHER],
    });
    expect(
      followupCandidates(list, { purchase_id: STORE, purchase_date: "2026-06-01" }).map(
        (c) => c.id,
      ),
    ).toEqual(["for-store", "free"]);
    expect(
      followupCandidates(list, { purchase_id: OTHER, purchase_date: "2026-06-01" }).map(
        (c) => c.id,
      ),
    ).toEqual(["for-other", "free"]);
    expect(followupCandidates(list, { purchase_id: OTHER, purchase_date: "2026-06-19" })).toEqual(
      [],
    );
  });

  it("omits a recognized reimbursement already linked to its purchase", async () => {
    const db = fakeDb({
      transactions: [
        credit("employer", { account_id: CHECKING, refund_of: RIDE, amount_cents: 2400 }),
      ],
      followup_receipt_links: [{ transaction_id: "employer" }],
    });
    const list = await receiptCandidates(db, { date: "2026-06-05", purchase_ids: [RIDE] });
    expect(
      followupCandidates(list, { purchase_id: RIDE, purchase_date: "2026-06-05" }).map((c) => c.id),
    ).toEqual([]);
  });

  it("falls back to unlinked credits only when no purchase ids are given", async () => {
    const db = fakeDb({ transactions: [credit("free", {}), credit("auto", { refund_of: STORE })] });
    expect(
      (await receiptCandidates(db, { account_id: CARD, date: "2026-06-01", purchase_ids: [] })).map(
        (c) => c.id,
      ),
    ).toEqual(["free"]);
  });
});

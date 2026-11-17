import { describe, expect, it } from "vitest";
import type { Db } from "../supabase";
import {
  descriptions as reviewDescriptions,
  descriptions as saveDescriptions,
  descriptions as summaryDescriptions,
  descriptions as trackerDescriptions,
  schemas,
  schemas as reviewSchemas,
  schemas as saveSchemas,
  schemas as summarySchemas,
  schemas as trackerSchemas,
  writes as TRACKER_WRITES,
} from "./test-tools";
import { runTrackerTool, runTrackerTool as runSave } from "./tools";

const id = "30000000-0000-6000-8000-000000000001";

describe("MCP tool contract", () => {
  it("every tool has a description, and every write is a real tool", () => {
    expect(Object.keys(summaryDescriptions).sort()).toEqual(Object.keys(summarySchemas).sort());
    expect(Object.keys(trackerDescriptions).sort()).toEqual(Object.keys(trackerSchemas).sort());
    expect(Object.keys(reviewDescriptions).sort()).toEqual(Object.keys(reviewSchemas).sort());
    expect(Object.keys(saveDescriptions).sort()).toEqual(Object.keys(saveSchemas).sort());
    for (const w of TRACKER_WRITES) expect(trackerSchemas).toHaveProperty(w);
  });
  it("one edit tool takes per-row notes, and search filters by tag", () => {
    expect(
      trackerSchemas.edit_transactions.safeParse({
        changes: [
          { id, note: "hi" },
          { id: "30000000-0000-6000-8000-000000000002", note: "" },
        ],
      }).success,
    ).toBe(true);
    expect(
      trackerSchemas.edit_transactions.safeParse({
        changes: [
          { id, note: "a" },
          { id, note: "b" },
        ],
      }).success,
    ).toBe(false);
    expect(trackerSchemas.search_transactions.parse({ tag: "Work" }).tag).toBe("Work");
  });
  it("caps AI-written notes at 300 characters with a clear error, without blocking edits that leave old notes alone", () => {
    const long = "x".repeat(301),
      ok = "x".repeat(300);
    const bad = trackerSchemas.edit_transactions.safeParse({ changes: [{ id, note: long }] });
    expect(bad.success).toBe(false);
    expect(JSON.stringify(bad.error)).toContain("limited to 300 characters");
    expect(
      trackerSchemas.edit_transactions.safeParse({ changes: [{ id, note: ok }] }).success,
    ).toBe(true);
    expect(
      trackerSchemas.edit_transactions.safeParse({ changes: [{ id, category: "Travel" }] }).success,
    ).toBe(true);
    expect(
      schemas.add_transaction.safeParse({ account: "A", amount: -1, memo: "M", note: long })
        .success,
    ).toBe(false);
    expect(
      saveSchemas.save_credit_use.safeParse({ credit_id: id, amount: 1, memo: long }).success,
    ).toBe(false);
    expect(schemas.save_travel_credit.safeParse({ id, memo: long }).success).toBe(false);
    expect(schemas.save_flight.safeParse({ id, memo: long }).success).toBe(false);
    expect(schemas.save_trip.safeParse({ id, memo: long }).success).toBe(false);
    expect(schemas.save_trip_item.safeParse({ id, memo: long }).success).toBe(false);
    expect(schemas.save_card_benefit.safeParse({ id, memo: long }).success).toBe(false);
    for (const k of ["save_flight", "save_trip", "save_trip_item"] as const)
      expect(schemas[k].safeParse({ id, memo: ok }).success).toBe(true);
    expect(saveSchemas.save_credit_use.safeParse({ id, memo: long }).success).toBe(false);
    expect(saveSchemas.save_credit_use.safeParse({ id, used_on: "2026-01-01" }).success).toBe(true);
  });
  it("save_flight links and unlinks charges on an existing flight", () => {
    expect(
      schemas.save_flight.safeParse({ id, add_transactions: [id], remove_transactions: [] })
        .success,
    ).toBe(true);
    expect(schemas.save_flight.safeParse({ id, add_transactions: ["not-a-uuid"] }).success).toBe(
      false,
    );
  });
  it("takes an avoidable premium that may exceed the use but never goes negative", () => {
    expect(
      saveSchemas.save_credit_use.safeParse({ credit_id: id, amount: 10, avoidable_premium: 50 })
        .success,
    ).toBe(true);
    expect(saveSchemas.save_credit_use.safeParse({ id, avoidable_premium: -1 }).success).toBe(
      false,
    );
    expect(saveSchemas.save_credit_use.safeParse({ id, avoidable_premium: null }).success).toBe(
      true,
    );
  });
  it("reports an unmatched reimbursement as a range without settling the IOU", async () => {
    const db = {
      from(table: string) {
        let fields = "";
        const q = {
          select(s: string) {
            fields = s;
            return q;
          },
          eq() {
            return q;
          },
          in() {
            return q;
          },
          lt() {
            return q;
          },
          order() {
            return q;
          },
          range() {
            return q;
          },
          maybeSingle() {
            return q;
          },
          then(resolve: (value: unknown) => unknown) {
            let data: unknown = [];
            if (table === "transactions" && fields.startsWith("*"))
              data = { id, amount_cents: -6000, refund_of: null, ious: [] };
            else if (table === "transactions" && fields === "amount_cents")
              data = [{ amount_cents: -6000 }];
            else if (table === "transactions" && fields === "amount_cents, refund_kind, refund_of")
              data = [{ amount_cents: 3000, refund_kind: "reimbursement", refund_of: id }];
            else if (table === "iou_status")
              data = [
                {
                  person: "Maya",
                  purchase_id: id,
                  owed_cents: 3000,
                  repaid_cents: 0,
                  status: "unpaid",
                },
              ];
            return Promise.resolve(resolve({ data, error: null }));
          },
        };
        return q;
      },
    } as unknown as Db;
    const result = JSON.parse(await runTrackerTool(db, "get_transaction", { id }));
    expect(result.breakdown).toMatchObject({
      actual: 30,
      owed_open: 30,
      possible_overlap: 30,
      projected: null,
      projected_min: 0,
      projected_max: 30,
      people: [{ person: "Maya", status: "unpaid" }],
    });
  });
});

describe("card bonuses and credit sources", () => {
  const id = "00000000-0000-6000-8000-000000000000";
  const card = {
    name: "Travel Card",
    account_id: null,
    annual_fee: 250,
    fee_date: null,
    open_date: null,
  };
  it("keeps sign-up bonuses in points and links credits to a card", () => {
    expect(
      saveSchemas.save_card.safeParse({
        ...card,
        bonus_points: 50000,
        bonus_program: "Travel Points",
        bonus_on: "2025-06-01",
      }).success,
    ).toBe(true);
    expect(saveSchemas.save_card.safeParse({ ...card, bonus_points: 1.5 }).success).toBe(false);
    expect(saveSchemas.save_card.safeParse({ ...card, bonus_points: -1 }).success).toBe(false);
    expect(schemas.save_travel_credit.safeParse({ id, card_id: id }).success).toBe(true);
    expect(schemas.save_travel_credit.safeParse({ id, card_id: "travel" }).success).toBe(false);
  });
});

describe("merchant names are never edited by accident", () => {
  it("no edit tool takes a field called memo; renaming is explicit", () => {
    const shape = trackerSchemas.edit_transactions.shape.changes.element.shape;
    expect(shape).not.toHaveProperty("memo");
    expect(shape).toHaveProperty("rename_merchant");
    expect(shape.note.description).toMatch(/bought/i);
    // the overlapping edit tools are gone, so there is one way to change a transaction
    for (const old of [
      "edit_transaction",
      "bulk_edit_transactions",
      "edit_transaction_details",
      "link_reimbursement",
      "categorize_transactions",
    ])
      expect({ ...schemas, ...trackerSchemas, ...reviewSchemas }).not.toHaveProperty(old);
  });
});

describe("MCP route", () => {
  it("rejects calls without a token", async () => {
    const { POST } = await import("../../app/api/mcp/route");
    const res = await POST(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    expect(res.status).toBe(401);
  });
});

describe("MCP dollar inputs", () => {
  it("refuse amounts that are not whole cents instead of rounding them", () => {
    const add = (amount: number) =>
      schemas.add_transaction.safeParse({ account: "Checking", amount, memo: "Walmart" }).success;
    expect(add(-12.34)).toBe(true);
    expect(add(-12.345)).toBe(false);
    expect(add(1e21)).toBe(false);
    expect(add(90071992547409.92)).toBe(false);
    expect(schemas.save_flight.shape.cash.safeParse(-1).success).toBe(false);
  });
});

describe("tools that add and edit", () => {
  const none = {
    from() {
      throw new Error("reached the database");
    },
  } as unknown as Db;
  it("never fills a default into an edit, so notes and status survive", () => {
    for (const k of [
      "save_iou",
      "save_expected",
      "save_credit_use",
      "save_benefit_use",
      "save_card",
      "save_holding",
      "save_account",
    ] as const)
      expect(saveSchemas[k].parse(k === "save_account" ? { account: "A" } : { id })).toEqual(
        k === "save_account" ? { account: "A" } : { id },
      );
  });
  it("says what a new record needs, and refuses add-only fields on an edit", async () => {
    await expect(runSave(none, "save_iou", { amount: 5 })).rejects.toThrow(
      "A new IOU needs person",
    );
    await expect(runSave(none, "save_expected", { purchase_id: id })).rejects.toThrow(
      "needs amount, due_on",
    );
    await expect(runSave(none, "save_iou", { id, person: "Theo" })).rejects.toThrow(
      "person can only be set when adding",
    );
    await expect(runSave(none, "save_credit_use", { id, credit_id: id })).rejects.toThrow(
      "credit_id can only be set when adding",
    );
    await expect(
      runSave(none, "save_points", {
        programs: [
          { program: "A", balance: 1 },
          { program: "B", expires_on: null },
        ],
      }),
    ).rejects.toThrow("one program at a time");
  });
  it("forgives only when told to", () => {
    const ok = (a: object) => saveSchemas.settle_person.safeParse({ person_id: id, ...a }).success;
    expect(ok({})).toBe(false);
    expect(ok({ amount: 20 })).toBe(false);
    expect(ok({ method: "bank" })).toBe(false);
    expect(ok({ method: "cash", transaction_id: id })).toBe(false);
    expect(ok({ method: "forgive", amount: 20 })).toBe(false);
    expect(ok({ method: "forgive", amount: 20, purchases: [id] })).toBe(true);
  });
  it("deletes several rows only for transactions, and more than ten only after an OK", async () => {
    const ids = Array.from(
      { length: 11 },
      (_, n) => `00000000-0000-6000-8000-${String(n).padStart(12, "0")}`,
    );
    expect(
      saveSchemas.delete_rows.safeParse({ table: "flights", ids: ids.slice(0, 2) }).success,
    ).toBe(false);
    await expect(runSave(none, "delete_rows", { table: "transactions", ids })).rejects.toThrow(
      "confirmed_count: 11",
    );
  });
});

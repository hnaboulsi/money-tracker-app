import { describe, it, expect } from "vitest";
import {
  nextStatement,
  paymentSchemas,
  paymentState,
  paymentWorkflow,
  type Statement,
} from "./payments";
import type { Db } from "./supabase";
const s = {
  balance_cents: 10000,
  paid_cents: 0,
  scheduled_cents: 0,
  planned_cents: 0,
  due_on: "2026-11-01",
};
describe("full statement payment workflow", () => {
  it("separates a plan and external schedule from actual posted payment", () => {
    expect(paymentState({ ...s, planned_cents: 10000 }, "2026-10-21").label).toMatch(/^Planned/);
    const scheduled = paymentState({ ...s, scheduled_cents: 10000 }, "2026-10-21");
    expect(scheduled.remaining_cents).toBe(10000);
    expect(scheduled.label).toMatch(/^Scheduled/);
    expect(paymentState({ ...s, paid_cents: 10000 }, "2026-10-21").label).toBe(
      "Paid · card posted",
    );
  });
  it("keeps scheduled but unposted overdue amounts visible and handles partials and zero", () => {
    expect(paymentState({ ...s, scheduled_cents: 10000 }, "2026-11-02").label).toMatch(/^Overdue/);
    expect(
      paymentState(
        { ...s, paid_cents: 2500, scheduled_cents: 3000, planned_cents: 2000 },
        "2026-10-21",
      ),
    ).toMatchObject({
      remaining_cents: 7500,
      to_arrange_cents: 4500,
      unplanned_cents: 2500,
    });
    expect(
      paymentState({ ...s, paid_cents: 2500, planned_cents: 10000 }, "2026-10-21"),
    ).toMatchObject({
      overlap_cents: 2500,
      label: "Review overlapping payment plans",
    });
    expect(paymentState({ ...s, balance_cents: 0 }, "2026-10-21").label).toBe("No payment due");
  });
  it("rejects guessed/malformed dates, negative balances and fractions of a cent", () => {
    const statement = {
      account_id: "10000000-0000-4000-8000-000000000001",
      closes_on: "2026-10-10",
      due_on: "2026-11-01",
      balance: 100,
    };
    expect(paymentSchemas.save_card_statement.safeParse(statement).success).toBe(true);
    for (const patch of [
      { balance: -1 },
      { balance: 1.001 },
      { due_on: "2026-10-10" },
      { closes_on: "2026-02-30" },
      { closes_on: "9999-01-01", due_on: "9999-02-01" },
    ])
      expect(paymentSchemas.save_card_statement.safeParse({ ...statement, ...patch }).success).toBe(
        false,
      );
    expect(
      paymentSchemas.save_card_payment.safeParse({
        statement_id: statement.account_id,
        amount: 0,
        scheduled_on: "2026-10-20",
      }).success,
    ).toBe(false);
  });
  it("keeps earlier unpaid cycles and overlapping schedules separate from the latest balance", async () => {
    const base = {
      ...s,
      account_id: "card",
      account_name: "Card",
      created_at: "2026-10-01",
      closes_on: "2026-09-20",
      autopay: "unknown",
      memo: "",
    };
    const rows: Statement[] = [
      { ...base, id: "old", latest: false, due_on: "2026-10-15", scheduled_cents: 10000 },
      {
        ...base,
        id: "new",
        latest: true,
        closes_on: "2026-10-20",
        due_on: "2026-11-15",
        balance_cents: 15000,
      },
      { ...base, id: "zero", latest: false, balance_cents: 0 },
    ];
    const db = {
      from: (table: string) => {
        const q = {
          select: () => q,
          eq: () => q,
          order: () => q,
          range: async () => ({
            data: table === "accounts" ? [{ id: "card", name: "Card" }] : rows,
            error: null,
          }),
        };
        return q;
      },
    } as unknown as Db;
    let workflow = await paymentWorkflow(db);
    expect(workflow.current.map((s) => s.id)).toEqual(["new"]);
    expect(workflow.current[0].remaining_cents).toBe(15000);
    expect(workflow.unresolved.map((s) => s.id)).toEqual(["old"]);
    expect(workflow.unresolved[0]).toMatchObject({
      scheduled_cents: 10000,
      remaining_cents: 10000,
    });
    expect(workflow.history.map((s) => s.id)).toEqual(["zero"]);
    rows[0].paid_cents = 10000;
    workflow = await paymentWorkflow(db);
    expect(workflow.unresolved[0].overlap_cents).toBe(10000);
    rows[0].scheduled_cents = 0;
    workflow = await paymentWorkflow(db);
    expect(workflow.unresolved).toEqual([]);
    expect(workflow.history.map((s) => s.id)).toEqual(["old", "zero"]);
    expect(workflow.current[0].remaining_cents).toBe(15000);
  });
});

it("estimates the next statement from the entered one: same due day, same close-to-due gap", () => {
  expect(nextStatement({ closes_on: "2026-05-14", due_on: "2026-06-08" })).toEqual({
    closes_on: "2026-06-13",
    due_on: "2026-07-08",
  });
  expect(nextStatement({ closes_on: "2026-05-05", due_on: "2026-06-02" })).toEqual({
    closes_on: "2026-06-04",
    due_on: "2026-07-02",
  });
  expect(nextStatement({ closes_on: "2026-12-12", due_on: "2027-01-09" })).toEqual({
    closes_on: "2027-01-12",
    due_on: "2027-02-09",
  });
  expect(nextStatement({ closes_on: "2026-12-06", due_on: "2027-01-31" }).due_on).toBe(
    "2027-02-28",
  );
});

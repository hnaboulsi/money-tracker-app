import { revalidatePath } from "next/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";
type Err = { message: string; code?: string } | null;
const rec = vi.hoisted(() => ({
  calls: [] as [string, unknown[]][],
  result: { data: null as unknown, error: null as unknown },
  queue: [] as { data: unknown; error: unknown }[],
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), unstable_rethrow: vi.fn() }));
import { redirect } from "next/navigation";
// Every query builder method records its call and returns the builder; awaiting it yields rec.result.
vi.mock("@/lib/supabase", async (orig) => {
  const real = await orig<typeof import("@/lib/supabase")>();
  const builder: object = new Proxy(
    {},
    {
      get: (_t, name: string) =>
        name === "then"
          ? (ok: (v: unknown) => unknown) =>
              Promise.resolve(rec.queue.shift() ?? rec.result).then(ok)
          : name === "maybeSingle"
            ? () =>
                Promise.resolve({
                  ...rec.result,
                  data: Array.isArray(rec.result.data)
                    ? (rec.result.data[0] ?? null)
                    : rec.result.data,
                })
            : (...args: unknown[]) => {
                rec.calls.push([name, args]);
                return builder;
              },
    },
  );
  return {
    ...real,
    db: async () => ({
      from: (t: string) => {
        rec.calls.push(["from", [t]]);
        return builder;
      },
      rpc: (name: string, args: unknown) => {
        rec.calls.push([name, [args]]);
        return Promise.resolve(rec.result);
      },
    }),
  };
});
import {
  addInquiry,
  deleteTxn,
  removeRecord,
  linkPurchase,
  quickEdit,
  renameAccount,
  saveFlight,
  saveSettings,
  setTransactionSplits,
  settleUp,
  dismissMatch,
  unlinkPurchase,
  editIou,
  addCreditUse,
  editCreditUse,
  saveAccount,
  saveCardStatement,
  saveCardPayment,
  updateTxn,
} from "./actions";

const ID = "20000000-0000-5000-8000-000000000001";
const PURCHASE = "20000000-0000-5000-8000-000000000002";
const form = (o: Record<string, string> = {}) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, v);
  if (!fd.has("_before"))
    fd.set(
      "_before",
      JSON.stringify(
        Object.fromEntries(
          Object.keys(o)
            .filter((k) => k !== "id")
            .map((k) => [k, k === "note" ? "Old note" : k === "category" ? "Old category" : ""]),
        ),
      ),
    );
  return fd;
};
const rows = (data: unknown, error: Err = null) => {
  rec.result = { data, error };
};
const called = (name: string) => rec.calls.filter(([n]) => n === name).map(([, a]) => a);
beforeEach(() => {
  vi.mocked(revalidatePath).mockClear();
  rec.calls.length = 0;
  rec.queue.length = 0;
  rows([{ id: "x" }]);
});

describe("IOU editing", () => {
  const old = { id: ID, amount: "-20.40", date: "2026-03-04", memo: "Old" };
  const edit = (patch: Record<string, string>) =>
    form({ ...old, ...patch, _before: JSON.stringify(old) });
  it("writes signed cents, an ISO date and memo, with no person or payment/purchase changes", async () => {
    rows([
      {
        id: ID,
        amount_cents: -2175,
        date: "2026-03-03",
        memo: "New",
        person_id: "person",
        transaction_id: PURCHASE,
        payment_id: "payment",
      },
    ]);
    expect(
      await editIou(edit({ amount: "-21.75", date: "2026-03-03", memo: " New " })),
    ).toMatchObject({ saved: { amount: "-21.75", date: "2026-03-03", memo: "New" } });
    expect(called("from")).toEqual([["ious"]]);
    expect(called("update")).toEqual([[{ amount_cents: -2175, date: "2026-03-03", memo: "New" }]]);
    expect(called("eq")).toEqual([
      ["id", ID],
      ["amount_cents", -2040],
      ["date", "2026-03-04"],
      ["memo", "Old"],
    ]);
  });
  it("returns validation, database and missing-row errors to the editor", async () => {
    expect(await editIou(edit({ amount: "0" }))).toHaveProperty("error", "Amount must not be zero");
    expect(await editIou(edit({ date: "03/05/2026" }))).toHaveProperty("error");
    expect(called("update")).toEqual([]);
    rows(null, { message: "Write rejected" });
    expect(await editIou(edit({ memo: "New" }))).toEqual({ error: "Write rejected" });
    rows([]);
    expect(await editIou(edit({ memo: "New" }))).toHaveProperty(
      "error",
      "That record no longer exists. Your draft is still here.",
    );
  });
});

describe("quickEdit", () => {
  it("saves category and note without touching flags, review history, merchant or money", async () => {
    expect(
      await quickEdit(form({ id: ID, category: "Food", note: "Dinner with Maya" })),
    ).toHaveProperty("saved");
    expect(called("update")).toEqual([[{ category: "Food", note: "Dinner with Maya" }]]);
    expect(called("eq")).toEqual([
      ["id", ID],
      ["category", "Old category"],
      ["note", "Old note"],
    ]);
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([
      ["/", "page"],
      ["/spending", "page"],
      ["/t/[id]", "page"],
      ["/credits", "page"],
    ]);
  });
  it("keeps omitted fields, and clears a note with an empty value", async () => {
    await quickEdit(form({ id: ID, note: "" }));
    expect(called("update")).toEqual([[{ note: null }]]);
  });
  it("returns save errors and rejects malformed ids before touching the database", async () => {
    rows(null, { message: "Save failed" });
    expect(await quickEdit(form({ id: ID, category: "Food" }))).toEqual({ error: "Save failed" });
    expect(revalidatePath).not.toHaveBeenCalled();
    rec.calls.length = 0;
    expect(await quickEdit(form({ id: "bad", category: "Food" }))).toHaveProperty("error");
    expect(called("update")).toEqual([]);
  });
  it("fails when the transaction no longer exists instead of reporting success", async () => {
    rows([]);
    expect(await quickEdit(form({ id: ID, note: "x" }))).toEqual({
      error: "That record no longer exists. Your draft is still here.",
    });
  });
});

describe("renameAccount", () => {
  it("renames exactly the account whose id was submitted, and refuses an empty name", async () => {
    expect(
      await renameAccount(
        form({ id: ID, name: "  Checking  ", _before: JSON.stringify({ name: "Old" }) }),
      ),
    ).toHaveProperty("saved");
    expect(called("update")).toEqual([[{ name: "Checking" }]]);
    expect(called("eq")).toEqual([
      ["id", ID],
      ["name", "Old"],
    ]);
    rec.calls.length = 0;
    expect(await renameAccount(form({ id: ID, name: "  " }))).toEqual({
      error: "Name can't be empty",
    });
    expect(called("update")).toEqual([]);
  });
  it("explains a duplicate name and a vanished account", async () => {
    rows(null, { message: "dup", code: "23505" });
    expect(
      await renameAccount(
        form({ id: ID, name: "First Bank", _before: JSON.stringify({ name: "Old" }) }),
      ),
    ).toEqual({ error: 'You already have an account named "First Bank"' });
    rows([]);
    expect(
      await renameAccount(
        form({ id: ID, name: "First Bank", _before: JSON.stringify({ name: "Old" }) }),
      ),
    ).toEqual({ error: "That record no longer exists. Your draft is still here." });
  });
});

describe("flight autosave", () => {
  it("refreshes Points without invalidating the account sidebar or other pages", async () => {
    expect(
      await saveFlight(
        form({
          id: ID,
          date: "2026-02-12",
          route: "DEN-BOS",
          memo: "Updated comment",
          _before: JSON.stringify({ date: "2026-02-12", route: "DEN-BOS", memo: "Old" }),
        }),
      ),
    ).toHaveProperty("saved");
    expect(called("eq")).toEqual([
      ["id", ID],
      ["memo", "Old"],
    ]);
    expect(called("update")[0][0]).toMatchObject({ memo: "Updated comment" });
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([["/points", "page"]]);
  });
});

describe("refund links", () => {
  it("links money back to a purchase with its kind, and unlinks both fields", async () => {
    expect(
      await linkPurchase(form({ id: ID, purchase: PURCHASE, kind: "reimbursement" })),
    ).toBeUndefined();
    expect(called("update")).toEqual([[{ refund_of: PURCHASE, refund_kind: "reimbursement" }]]);
    rec.calls.length = 0;
    await unlinkPurchase(form({ id: ID }));
    expect(called("update")).toEqual([[{ refund_of: null, refund_kind: null }]]);
  });
  it("rejects an unknown kind, a bad purchase id, and a transaction that refunds itself", async () => {
    expect(await linkPurchase(form({ id: ID, purchase: PURCHASE, kind: "income" }))).toHaveProperty(
      "error",
    );
    expect(await linkPurchase(form({ id: ID, purchase: "nope", kind: "refund" }))).toEqual({
      error: expect.stringContaining("Pick a purchase"),
    });
    expect(await linkPurchase(form({ id: ID, purchase: ID, kind: "refund" }))).toEqual({
      error: "A transaction can't refund itself",
    });
    expect(called("update")).toEqual([]);
  });
});

describe("deleteTxn and saveSettings", () => {
  it("explains linked records, and a transaction that is already gone", async () => {
    rows(null, { message: "fk", code: "23503" });
    expect(await deleteTxn(form({ id: ID }))).toEqual({
      error: "Remove its IOUs, refunds and links first",
    });
    rows([]);
    expect(await deleteTxn(form({ id: ID }))).toEqual({
      error: "That transaction no longer exists",
    });
  });
  it("saves the refund-month setting from the checkbox", async () => {
    await saveSettings(form({ refunds_in_purchase_month: "on", _before: "{}" }));
    expect(called("update")).toEqual([[{ refunds_in_purchase_month: true }]]);
    rec.calls.length = 0;
    await saveSettings(form({ _before: JSON.stringify({ refunds_in_purchase_month: "on" }) }));
    expect(called("update")).toEqual([[{ refunds_in_purchase_month: false }]]);
    expect(called("eq")).toEqual([
      ["id", true],
      ["refunds_in_purchase_month", true],
    ]);
  });
});

describe("setTransactionSplits", () => {
  const allocations = [
    { category: "Food", amount_cents: 3000, description: "Groceries" },
    { category: "Home", amount_cents: 2000, description: "" },
  ];
  it("saves via the shared RPC with an allocation baseline and immediately refreshes affected pages", async () => {
    rows({ allocations, log: "log" });
    expect(await setTransactionSplits(ID, allocations, [], -5000)).toEqual({ allocations });
    expect(called("set_transaction_splits")).toEqual([
      [{ p_id: ID, p_allocations: allocations, p_before: [], p_amount_cents: -5000 }],
    ]);
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([
      ["/", "page"],
      ["/spending", "page"],
      ["/investments", "page"],
      ["/t/[id]", "page"],
    ]);
  });
  it("keeps a failed split draft and does not report success or refresh pages", async () => {
    rows(null, { message: "Splits changed elsewhere" });
    expect(await setTransactionSplits(ID, allocations, [], -5000)).toEqual({
      error: "Splits changed elsewhere",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("addInquiry", () => {
  it("links a typed name to the matching card, matched literally, and keeps other names as typed", async () => {
    rec.queue.push(
      { data: [{ id: ID, name: "Travel Card" }], error: null },
      { data: [], error: null },
    );
    await addInquiry(
      form({ date: "2026-02-10", bureau: "experian", card_name: "travel card", memo: "" }),
    );
    expect(called("ilike")).toEqual([
      ["name", "travel card"],
      ["card_name", "Travel Card"],
    ]);
    expect(called("add_inquiries")[0]).toEqual([
      {
        rows: [
          {
            date: "2026-02-10",
            bureau: "experian",
            card_id: ID,
            card_name: "Travel Card",
            memo: "",
          },
        ],
      },
    ]);
    rec.calls.length = 0;
    rows([]);
    await addInquiry(
      form({ date: "2026-02-10", bureau: "equifax", card_name: "50%_Bank", memo: "" }),
    );
    expect(called("ilike")).toEqual([
      ["name", "50\\%\\_Bank"],
      ["card_name", "50\\%\\_Bank"],
    ]);
    expect(called("add_inquiries")[0]).toEqual([
      {
        rows: [
          { date: "2026-02-10", bureau: "equifax", card_id: null, card_name: "50%_Bank", memo: "" },
        ],
      },
    ]);
  });
  it("says a repeat of an existing inquiry is already recorded instead of dropping it silently", async () => {
    rec.queue.push({ data: [], error: null }, { data: [{ id: "existing" }], error: null });
    expect(
      await addInquiry(
        form({
          date: "2026-02-10",
          bureau: "experian",
          card_name: "First Bank",
          memo: "second card",
        }),
      ),
    ).toEqual({
      error: "That inquiry is already recorded (same lender, bureau and date). Edit it instead.",
    });
    expect(called("add_inquiries")).toEqual([]);
  });
});

describe("removeRecord", () => {
  it("returns to the list after deleting from the item's own page, and stays put on an error", async () => {
    vi.mocked(redirect).mockClear();
    rows(null);
    await removeRecord(form({ table: "trips", id: ID, next: "/trips" }));
    expect(called("delete")).toHaveLength(1);
    expect(vi.mocked(redirect).mock.calls).toEqual([["/trips"]]);
    vi.mocked(redirect).mockClear();
    rows(null, { message: "nope", code: "23503" });
    expect(await removeRecord(form({ table: "trips", id: ID, next: "/trips" }))).toEqual({
      error: "This item still has linked records. Remove or reassign them first.",
    });
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("trip transaction links", () => {
  it("applies only the link delta through the atomic database function", async () => {
    const { setTripTransaction } = await import("./actions");
    await setTripTransaction(form({ trip_id: ID, transaction_id: ID }));
    await setTripTransaction(form({ trip_id: ID, transaction_id: ID, remove: "1" }));
    expect(called("set_trip_transactions")).toEqual([
      [{ p_trip: ID, p_add: [ID], p_remove: [] }],
      [{ p_trip: ID, p_add: [], p_remove: [ID] }],
    ]);
    expect(called("update")).toEqual([]);
  });
});

describe("settleUp", () => {
  it("records the payment that settled it and refuses a balance that changed", async () => {
    await settleUp(form({ person_id: ID, transaction_id: PURCHASE, balance: "4200" }));
    expect(called("settle_person")).toEqual([
      [expect.objectContaining({ person: ID, repayment: PURCHASE, expected_balance: 4200 })],
    ]);
  });
  it("records a cash settlement separately from forgiveness", async () => {
    await settleUp(form({ person_id: ID, transaction_id: "cash", balance: "500" }));
    expect(called("settle_person")).toEqual([
      [expect.objectContaining({ person: ID, expected_balance: 500, cash: true })],
    ]);
  });
});

describe("dismissMatch", () => {
  it("tags the payment so Payments to match stops suggesting it, keeping its other tags", async () => {
    rows({ tags: ["trip"] });
    await dismissMatch(form({ id: ID }));
    expect(called("update")).toEqual([[{ tags: ["trip", "not a repayment"] }]]);
  });
});

it("rejects invalid card bonus points before a write can clear the saved balance", async () => {
  const { saveCard } = await import("./actions");
  for (const bonus_points of ["not a number", "Infinity", "999999999999999999999999"]) {
    rec.calls = [];
    const result = await saveCard(form({ name: "Test Card", bonus_points }));
    expect(result).toEqual({ error: expect.any(String) });
    expect(rec.calls.some(([method]) => method === "insert" || method === "update")).toBe(false);
  }
});

describe("validation messages", () => {
  it("counts a credit use in spending only with the date it was used", async () => {
    expect(
      await addCreditUse(
        form({ credit_id: ID, amount: "10", expense_category: "Food", used_on: "" }),
      ),
    ).toHaveProperty("error", "To count this in spending, add the date it was used");
    expect(
      await editCreditUse(form({ id: ID, amount: "10", expense_category: "Food", used_on: "" })),
    ).toHaveProperty("error", "To count this in spending, add the date it was used");
    expect(called("insert")).toEqual([]);
    expect(called("update")).toEqual([]);
  });
  it("explains a duplicate account or statement instead of showing the database error", async () => {
    rows(null, {
      code: "23505",
      message: 'duplicate key value violates unique constraint "accounts_name_key"',
    });
    expect(await saveAccount(form({ name: "Checking", kind: "checking" }))).toEqual({
      error: 'You already have an account named "Checking"',
    });
    rows(null, {
      code: "23505",
      message:
        'duplicate key value violates unique constraint "card_statements_account_id_closes_on_key"',
    });
    expect(
      await saveCardStatement(
        form({
          account_id: ID,
          closes_on: "2026-04-01",
          due_on: "2026-04-25",
          autopay: "unknown",
          balance: "100",
        }),
      ),
    ).toEqual({ error: "This card already has a statement that closed on that date" });
  });
  it("reads statement and payment amounts written with a dollar sign", async () => {
    expect(
      await saveCardStatement(
        form({
          account_id: ID,
          closes_on: "2026-04-01",
          due_on: "2026-04-25",
          autopay: "unknown",
          balance: "$1,500.50",
        }),
      ),
    ).toBeUndefined();
    expect(called("insert")[0][0]).toMatchObject({ balance_cents: 150050 });
    expect(
      await saveCardPayment(form({ statement_id: ID, amount: "$100", scheduled_on: "2026-04-20" })),
    ).toBeUndefined();
    expect(called("insert")[1][0]).toMatchObject({ amount_cents: 10000 });
  });
  it("refuses a zero amount when editing a transaction", async () => {
    expect(
      await updateTxn(
        form({
          id: ID,
          memo: "Shop",
          amount: "0",
          date: "2026-04-01",
          account_id: ID,
          _before: JSON.stringify({
            memo: "Shop",
            amount: "5.00",
            date: "2026-04-01",
            account_id: ID,
          }),
        }),
      ),
    ).toHaveProperty("error", "Amount must not be zero");
    expect(called("update")).toEqual([]);
  });
});

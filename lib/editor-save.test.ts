import { expect, it } from "vitest";
import type { Db } from "./supabase";
import { saveEditor } from "./editor-save";
import { toCents } from "./money";
function fixture(current: Record<string, unknown> | null) {
  const state = { current };
  const db = {
    from() {
      const filters: ((r: Record<string, unknown>) => boolean)[] = [];
      let patch: Record<string, unknown> | undefined;
      const q = {
        update(p: Record<string, unknown>) {
          patch = p;
          return q;
        },
        eq(k: string, v: unknown) {
          filters.push((r) => r[k] === v);
          return q;
        },
        is(k: string, v: unknown) {
          filters.push((r) => r[k] === v);
          return q;
        },
        select() {
          return q;
        },
        maybeSingle() {
          return Promise.resolve({ data: state.current, error: null });
        },
        then(resolve: (r: unknown) => unknown) {
          const matched = state.current && filters.every((f) => f(state.current!));
          if (matched && patch) Object.assign(state.current!, patch);
          return Promise.resolve(resolve({ data: matched ? [state.current] : [], error: null }));
        },
      };
      return q;
    },
  } as unknown as Db;
  return { state, db };
}
const fd = (now: Record<string, string>, before: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(now)) f.set(k, v);
  f.set("_before", JSON.stringify(before));
  return f;
};
const build = (f: FormData) => ({
  memo: String(f.get("memo") ?? "").trim(),
  cash_cents: Number(f.get("cash")) * 100,
  needs_review: f.get("needs_review") === "on",
});
const before = { id: "flight", memo: "Old", cash: "100", needs_review: "on" };
it("a comment preserves newer MCP financial changes and returns an acknowledged baseline", async () => {
  const { db, state } = fixture({
    id: "flight",
    memo: "Old",
    cash_cents: 20000,
    needs_review: true,
  });
  const result = await saveEditor(db, "flights", fd({ ...before, memo: " New " }, before), build);
  expect(state.current).toEqual({
    id: "flight",
    memo: "New",
    cash_cents: 20000,
    needs_review: true,
  });
  expect(result).toHaveProperty("saved.memo", "New");
  expect(result).toHaveProperty("saved.cash", "200.00");
});
it("conflicting same-field saves fail without writing other changes", async () => {
  const { db, state } = fixture({
    id: "flight",
    memo: "MCP",
    cash_cents: 10000,
    needs_review: true,
  });
  await expect(
    saveEditor(db, "flights", fd({ ...before, memo: "Browser", cash: "50" }, before), build),
  ).rejects.toThrow("changed elsewhere");
  expect(state.current).toEqual({
    id: "flight",
    memo: "MCP",
    cash_cents: 10000,
    needs_review: true,
  });
});
it("unchecked checkboxes save false and keep unrelated values", async () => {
  const { db, state } = fixture({
    id: "flight",
    memo: "Old",
    cash_cents: 10000,
    needs_review: true,
  });
  const { needs_review: _ignored, ...now } = before;
  void _ignored;
  await saveEditor(db, "flights", fd(now, before), build);
  expect(state.current?.needs_review).toBe(false);
});
it("a deleted record is distinct from a conflict and cannot report Saved", async () => {
  const { db } = fixture(null);
  await expect(
    saveEditor(db, "flights", fd({ ...before, memo: "New" }, before), build),
  ).rejects.toThrow("no longer exists");
});
it("an already-applied retry succeeds without restoring unrelated fields", async () => {
  const { db, state } = fixture({
    id: "flight",
    memo: "New",
    cash_cents: 20000,
    needs_review: true,
  });
  await saveEditor(db, "flights", fd({ ...before, memo: "New" }, before), build);
  expect(state.current?.cash_cents).toBe(20000);
});

it("saves an expected refund without replacing its linked purchase or receipt state", async () => {
  const { db, state } = fixture({
    id: "followup",
    expected_cents: 10000,
    due_on: "2026-12-01",
    memo: "Old",
    purchase_id: "purchase",
    closed: true,
  });
  const old = { id: "followup", amount: "100.00", due_on: "2026-12-01", memo: "Old" };
  const build = (f: FormData) => ({
    expected_cents: Number(f.get("amount")) * 100,
    due_on: String(f.get("due_on")),
    memo: String(f.get("memo")),
  });
  const result = await saveEditor(db, "followups", fd({ ...old, amount: "90.00" }, old), build);
  expect(state.current).toMatchObject({
    expected_cents: 9000,
    purchase_id: "purchase",
    closed: true,
  });
  expect(result).toHaveProperty("saved.amount", "90.00");
});

it.each([
  ["travel_credits", "cost", "cost_cents"],
  ["flights", "fare", "fare_cents"],
  ["flights", "extras", "extras_cents"],
  ["flights", "my_cost", "my_cost_cents"],
  ["cards", "bonus_min_spend", "bonus_min_spend_cents"],
])(
  "returns the current %s currency value for an unchanged %s field",
  async (table, field, column) => {
    const fd = new FormData();
    fd.set("id", "x");
    fd.set(field, "10.00");
    fd.set("memo", "new");
    fd.set("_before", JSON.stringify({ id: "x", [field]: "10.00", memo: "old" }));
    const q = {
      update: () => q,
      eq: () => q,
      is: () => q,
      select: async () => ({ data: [{ id: "x", [column]: 2000, memo: "new" }], error: null }),
    };
    const db = { from: () => q } as unknown as Db;
    const saved = await saveEditor(db, table as Parameters<typeof saveEditor>[1], fd, (data) => ({
      [column]: toCents(String(data.get(field))),
      memo: String(data.get("memo")),
    }));
    expect(saved?.saved[field]).toBe("20.00");
  },
);

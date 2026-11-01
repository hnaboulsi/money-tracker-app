import { expect, test } from "vitest";
import type { Db } from "../supabase";
import { compareBalance, syncHoldings } from "./balances";
import type { SyncContext } from "./context";

type Holding = {
  id: string;
  account_id: string;
  source: string;
  source_id: string | null;
  symbol: string;
  shares?: string;
  market_value_cents?: number;
  cost_basis_cents?: number;
};
function memoryContext(rows: Holding[]): SyncContext {
  const db = {
    from() {
      const filters: ((r: Holding) => boolean)[] = [];
      let action = "select";
      let values: Partial<Holding> = {};
      const query = {
        select() {
          return query;
        },
        abortSignal() {
          return query;
        },
        eq(key: keyof Holding, value: unknown) {
          filters.push((r) => r[key] === value);
          return query;
        },
        in(key: keyof Holding, value: unknown[]) {
          filters.push((r) => value.includes(r[key]));
          return query;
        },
        update(v: Partial<Holding>) {
          action = "update";
          values = v;
          return query;
        },
        insert(v: Partial<Holding>) {
          action = "insert";
          values = v;
          return query;
        },
        delete() {
          action = "delete";
          return query;
        },
        then(resolve: (r: unknown) => unknown) {
          const matched = rows.filter((r) => filters.every((f) => f(r)));
          if (action === "update") matched.forEach((r) => Object.assign(r, values));
          if (action === "insert") rows.push({ id: "new", ...values } as Holding);
          if (action === "delete") matched.forEach((r) => rows.splice(rows.indexOf(r), 1));
          return Promise.resolve(resolve({ data: matched.map((r) => ({ ...r })), error: null }));
        },
      };
      return query;
    },
  } as unknown as Db;
  return { db, signal: new AbortController().signal, checkpoint: async () => {}, token: "token" };
}

test("broker sync adopts manual holdings once and preserves omitted basis", async () => {
  const rows: Holding[] = [
    {
      id: "existing",
      account_id: "account",
      source: "manual",
      source_id: null,
      symbol: "ABC",
      cost_basis_cents: 20000,
      market_value_cents: 10000,
    },
  ];
  const ctx = memoryContext(rows);
  const feed = [{ id: "provider-id", symbol: "ABC", shares: "4.00", market_value: "520.00" }];
  await syncHoldings(ctx, "account", feed);
  await syncHoldings(ctx, "account", feed);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: "existing",
    source: "simplefin",
    source_id: "provider-id",
    cost_basis_cents: 20000,
    market_value_cents: 52000,
  });
  await syncHoldings(ctx, "account", [{ ...feed[0], market_value: "0" }]);
  expect(rows[0].market_value_cents).toBe(0);
});

test("an empty holdings list from the broker keeps positions and their cost basis", async () => {
  const rows: Holding[] = [
    {
      id: "h",
      account_id: "account",
      source: "simplefin",
      source_id: "p",
      symbol: "ABC",
      cost_basis_cents: 20000,
    },
  ];
  expect(await syncHoldings(memoryContext(rows), "account", [])).toBe(0);
  expect(rows).toEqual([
    {
      id: "h",
      account_id: "account",
      source: "simplefin",
      source_id: "p",
      symbol: "ABC",
      cost_basis_cents: 20000,
    },
  ]);
});

test("ambiguous manual matches are left alone and the sync keeps going", async () => {
  const rows: Holding[] = ["a", "b"].map((id) => ({
    id,
    account_id: "account",
    source: "manual",
    source_id: null,
    symbol: "ABC",
  }));
  await syncHoldings(memoryContext(rows), "account", [{ id: "provider", symbol: "ABC" }]);
  expect(rows.filter((r) => r.source === "manual")).toHaveLength(2);
  expect(rows.find((r) => r.source === "simplefin")).toMatchObject({
    source_id: "provider",
    symbol: "ABC",
  });
});

test("a changed broker ID preserves the adopted holding and basis, even on retry", async () => {
  const rows: Holding[] = [
    {
      id: "existing",
      account_id: "A",
      source: "manual",
      source_id: null,
      symbol: "ABC",
      cost_basis_cents: 20000,
    },
  ];
  const ctx = memoryContext(rows);
  for (const id of ["old", "new", "new"])
    await syncHoldings(ctx, "A", [{ id, symbol: "ABC", market_value: "520" }]);
  expect(rows).toMatchObject([
    { id: "existing", source_id: "new", cost_basis_cents: 20000, market_value_cents: 52000 },
  ]);
});

test("two incoming positions sharing a symbol cannot arbitrarily inherit manual basis", async () => {
  const rows: Holding[] = [
    {
      id: "manual",
      account_id: "A",
      source: "manual",
      source_id: null,
      symbol: "ABC",
      cost_basis_cents: 20000,
    },
  ];
  await syncHoldings(memoryContext(rows), "A", [
    { id: "a", symbol: "ABC" },
    { id: "b", symbol: "abc" },
  ]);
  expect(rows[0]).toMatchObject({ source: "manual", cost_basis_cents: 20000 });
  expect(rows).toHaveLength(3);
});

test("balance check accepts lag, flips a card in credit, and reports real gaps", () => {
  expect(compareBalance("credit", -21000, [-21000, 19000], 0).status).toBe("ok");
  expect(compareBalance("credit", -19000, [-21000, 19000], 0)).toEqual({
    status: "sign",
    corrected: 19000,
  });
  expect(compareBalance("checking", 30250, [30000], 0)).toEqual({
    status: "drift",
    difference: 250,
    ledger: 30000,
  });
  expect(compareBalance("checking", -19000, [19000], 0).status).toBe("drift");
});

import { expect, it, vi } from "vitest";
import { allocationCents, validateAllocations } from "./category-splits";
import { saveCategorySplits } from "./category-split-store";
import { schemas as trackerSchemas } from "./mcp/test-tools";
import { runTrackerTool } from "./mcp/tools";
import type { Db } from "./supabase";
const id = "a4000000-0000-4000-8000-000000000001";
const splits = [
  { category: "Food & Dining", amount_cents: 2500, description: "Groceries" },
  { category: "Home Supplies", amount_cents: 1000, description: "" },
  { category: "Personal Care", amount_cents: 500, description: "" },
];
it("parses exact cents without rounding or binary floating point drift", () => {
  for (const [input, cents] of [
    ["25.00", 2500],
    [".01", 1],
    ["0.10", 10],
    ["$1,234.56", 123456],
  ] as const)
    expect(allocationCents(input)).toBe(cents);
  for (const input of ["1.005", "1.999", "-1.00", "NaN", "", "1e3", "999999999999999999"])
    expect(() => allocationCents(input)).toThrow();
  expect(
    validateAllocations(
      [
        { category: "Food", amount_cents: 10 },
        { category: "Home", amount_cents: 20 },
      ],
      -30,
    ),
  ).toHaveLength(2);
});
it("keeps unsplit rows compatible and rejects unbalanced or invalid allocations", () => {
  expect(validateAllocations([], -4000)).toEqual([]);
  expect(validateAllocations(splits, -4000)).toEqual(splits);
  expect(() => validateAllocations(splits, -3999)).toThrow(/exactly/);
  for (const bad of [
    [{ category: "Food", amount_cents: 4000 }],
    [
      { category: "", amount_cents: 2000 },
      { category: "Home", amount_cents: 2000 },
    ],
    [
      { category: "Food", amount_cents: 2000.5 },
      { category: "Home", amount_cents: 1999.5 },
    ],
    [
      { category: "Food", amount_cents: -1 },
      { category: "Home", amount_cents: 4001 },
    ],
  ])
    expect(() => validateAllocations(bad, -4000)).toThrow();
});
it("passes exact allocation and amount baselines to one atomic write and surfaces conflicts", async () => {
  const rpc = vi.fn(async () => ({ data: { allocations: splits, log: "log" }, error: null }));
  const db = { rpc } as unknown as Db;
  expect(await saveCategorySplits(db, id, splits, [], -4000)).toEqual({
    allocations: splits,
    log: "log",
  });
  expect(rpc).toHaveBeenCalledWith("set_transaction_splits", {
    p_id: id,
    p_allocations: splits,
    p_before: [],
    p_amount_cents: -4000,
  });
  rpc.mockResolvedValueOnce({
    data: null,
    error: { message: "Splits changed elsewhere" },
  } as never);
  await expect(saveCategorySplits(db, id, [], splits, -4000)).rejects.toThrow("changed elsewhere");
});
it("MCP uses positive dollar allocations, rejects subcent inputs, and [] removes splits", () => {
  expect(
    trackerSchemas.set_transaction_splits.parse({ transaction_id: id, allocations: [] }),
  ).toEqual({ transaction_id: id, allocations: [] });
  for (const amount of [1.001, -1, 0])
    expect(
      trackerSchemas.set_transaction_splits.safeParse({
        transaction_id: id,
        allocations: [
          { category: "Food", amount },
          { category: "Home", amount: 1 },
        ],
      }).success,
    ).toBe(false);
});
function dbFixture(existing = splits.slice(0, 0)) {
  const calls: [string, unknown[]][] = [];
  const rpc = vi.fn((name: string, args: unknown) => {
    calls.push([name, [args]]);
    if (name === "set_transaction_splits")
      return Promise.resolve({ data: { allocations: splits, log: "log" }, error: null });
    return builder("transactions");
  });
  function builder(table: string) {
    const chain: object = new Proxy(
      {},
      {
        get: (_, key: string) =>
          key === "then"
            ? (resolve: (r: unknown) => unknown) =>
                Promise.resolve({
                  data:
                    table === "transactions"
                      ? [{ id, amount_cents: -4000, account_id: "account", refund_of: null }]
                      : table === "accounts"
                        ? [{ id: "account", name: "Bank" }]
                        : table === "transaction_allocations"
                          ? existing.map((a, position) => ({ ...a, transaction_id: id, position }))
                          : [],
                  error: null,
                }).then(resolve)
            : (...args: unknown[]) => {
                calls.push([key, args]);
                if (key === "maybeSingle")
                  return Promise.resolve({
                    data: { id, amount_cents: -4000, account_id: "account" },
                    error: null,
                  });
                return chain;
              },
      },
    );
    return chain;
  }
  return { db: { rpc, from: (table: string) => builder(table) } as unknown as Db, calls, rpc };
}
it("MCP category search filters allocated categories in the database before limiting", async () => {
  const { db, calls } = dbFixture();
  const result = JSON.parse(
    await runTrackerTool(db, "search_transactions", { category: "Food_100%" }),
  );
  expect(calls).toContainEqual([
    "transactions_in_category",
    [{ p_category: "Food_100%", p_uncategorized: false }],
  ]);
  expect(result[0]).toMatchObject({ id, amount: -40, category_allocations: [] });
});
it("MCP split tool saves allocations, preserves transaction data and reports clear validation errors", async () => {
  const { db, rpc } = dbFixture();
  const result = JSON.parse(
    await runTrackerTool(db, "set_transaction_splits", {
      transaction_id: id,
      allocations: splits.map((s) => ({
        category: s.category,
        amount: s.amount_cents / 100,
        description: s.description,
      })),
    }),
  );
  expect(result).toMatchObject({ saved: true, transaction_id: id, allocations: splits });
  expect(rpc).toHaveBeenCalledWith("set_transaction_splits", {
    p_id: id,
    p_allocations: splits,
    p_before: [],
    p_amount_cents: -4000,
  });
  await expect(
    runTrackerTool(db, "set_transaction_splits", {
      transaction_id: id,
      allocations: [
        { category: "Food", amount: 25 },
        { category: "Home", amount: 10 },
      ],
    }),
  ).rejects.toThrow(/exactly 40.00/);
});

it("prorates partial and one-cent money back exactly, matching accounting rounding", async () => {
  const { prorateAllocations } = await import("./category-splits");
  expect(prorateAllocations(splits, 800).map((a) => a.amount_cents)).toEqual([500, 200, 100]);
  expect(prorateAllocations(splits, 1).map((a) => a.amount_cents)).toEqual([0, 0, 1]);
  for (let amount = 1; amount < 1000; amount++)
    expect(prorateAllocations(splits, amount).reduce((sum, a) => sum + a.amount_cents, 0)).toBe(
      amount,
    );
});

it("MCP search returns category allocations while retaining the original whole transaction amount", async () => {
  const { db } = dbFixture(splits);
  const [transaction] = JSON.parse(await runTrackerTool(db, "search_transactions", {}));
  expect(transaction).toMatchObject({ id, amount: -40, category_allocations: splits });
});

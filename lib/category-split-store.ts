import { z } from "zod";
import { all, must, type Db } from "./supabase";
import { validateAllocations, type CategoryAllocation } from "./category-splits";

export async function loadCategorySplits(db: Db, ids: string[]) {
  const unique = [...new Set(ids)];
  const parts = Array.from({ length: Math.ceil(unique.length / 100) }, (_, i) =>
    unique.slice(i * 100, i * 100 + 100),
  );
  const rows = (
    await Promise.all(
      parts.map((ids) =>
        all((f, t) =>
          db
            .from("transaction_allocations")
            .select("transaction_id,category,amount_cents,description,position")
            .in("transaction_id", ids)
            .order("transaction_id")
            .order("position")
            .range(f, t),
        ),
      ),
    )
  ).flat();
  const grouped: Record<string, CategoryAllocation[]> = {};
  for (const { transaction_id, category, amount_cents, description } of rows)
    (grouped[transaction_id] ??= []).push({ category, amount_cents, description });
  return grouped;
}
export async function saveCategorySplits(
  db: Db,
  id: string,
  input: unknown,
  before: CategoryAllocation[],
  amount_cents: number,
) {
  z.uuid().parse(id);
  const allocations = validateAllocations(input, amount_cents);
  return must(
    await db.rpc("set_transaction_splits", {
      p_id: id,
      p_allocations: allocations,
      p_before: validateAllocations(before, amount_cents),
      p_amount_cents: amount_cents,
    }),
  ) as { allocations: CategoryAllocation[]; log: string };
}

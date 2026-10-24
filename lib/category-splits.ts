import { toCents } from "./money";

export type CategoryAllocation = { category: string; amount_cents: number; description: string };

// Split entry is stricter than general amount entry: never round away a fraction of a cent.
export function allocationCents(raw: string) {
  const s = raw.trim().replace(/[$,\s]/g, "");
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(s))
    throw new Error("Use dollar amounts with at most two decimal places");
  const n = toCents(s);
  if (!Number.isSafeInteger(n)) throw new Error("Amount is too large");
  return n;
}
export function validateAllocations(input: unknown, amount_cents: number): CategoryAllocation[] {
  if (!Number.isSafeInteger(amount_cents))
    throw new Error("Transaction amount must be integer cents");
  if (!Array.isArray(input) || input.length > 100 || input.length === 1)
    throw new Error("Use 2 to 100 allocations, or remove the split");
  const allocations = input.map((value: unknown) => {
    if (!value || typeof value !== "object") throw new Error("Check every allocation");
    const { category, amount_cents, description = "" } = value as Record<string, unknown>;
    if (typeof category !== "string" || !category.trim() || category.trim().length > 200)
      throw new Error("Choose a category for every allocation (up to 200 characters)");
    if (
      typeof amount_cents !== "number" ||
      !Number.isSafeInteger(amount_cents) ||
      amount_cents <= 0
    )
      throw new Error("Allocation amounts must be positive integer cents");
    if (typeof description !== "string" || description.length > 2000)
      throw new Error("Keep allocation descriptions under 2000 characters");
    return { category: category.trim(), amount_cents, description };
  });
  if (
    allocations.length &&
    allocations.reduce((s, a) => s + BigInt(a.amount_cents), BigInt(0)) !==
      BigInt(Math.abs(amount_cents))
  )
    throw new Error(`Allocations must total exactly ${(Math.abs(amount_cents) / 100).toFixed(2)}`);
  return allocations;
}

// Match spending_entries cumulative integer rounding, including credits smaller than the row count.
export function prorateAllocations(
  allocations: CategoryAllocation[],
  amount_cents: number,
): CategoryAllocation[] {
  const total = allocations.reduce((sum, a) => sum + BigInt(a.amount_cents), BigInt(0));
  let cumulative = BigInt(0),
    previous = BigInt(0);
  return allocations.map((a) => {
    cumulative += BigInt(a.amount_cents);
    const through = total ? (BigInt(Math.abs(amount_cents)) * cumulative) / total : BigInt(0);
    const amount = Number(through - previous);
    previous = through;
    return { ...a, amount_cents: amount };
  });
}

export function splitError(error: unknown) {
  if (error && typeof error === "object" && "issues" in error && Array.isArray(error.issues))
    return String(error.issues[0]?.message ?? "Check the allocations");
  return (error as Error).message;
}

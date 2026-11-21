"use client";
import { useRef, useState, useTransition } from "react";
import {
  allocationCents,
  validateAllocations,
  splitError,
  type CategoryAllocation,
} from "@/lib/category-splits";
import { fmt } from "@/lib/money";
import { setTransactionSplits } from "@/app/actions";
import { CategoryInput } from "./category-input";

type Draft = { key: number; category: string; amount: string; description: string };
const cents = (amount: string) => (amount.trim() ? allocationCents(amount) : 0);

export function CategorySplitEditor({
  id,
  amount_cents,
  category,
  allocations,
  onClose,
}: {
  id: string;
  amount_cents: number;
  category: string | null;
  allocations: CategoryAllocation[];
  onClose: () => void;
}) {
  const nextKey = useRef(allocations.length || 2);
  const baseline = useRef(allocations);
  const [rows, setRows] = useState<Draft[]>(() =>
    allocations.length
      ? allocations.map((a, i) => ({
          key: i,
          category: a.category,
          amount: (a.amount_cents / 100).toFixed(2),
          description: a.description,
        }))
      : [
          { key: 0, category: category ?? "", amount: "", description: "" },
          { key: 1, category: "", amount: "", description: "" },
        ],
  );
  // A new split keeps the transaction's own category in the first row and lets that row take whatever the others leave,
  // so splitting off one item is: pick its category, type its amount, save. Typing in the first row turns this off.
  const [autoFirst, setAutoFirst] = useState(!allocations.length);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const busy = useRef(false);
  const total = Math.abs(amount_cents);
  let others: number | null = 0;
  try {
    for (const row of rows.slice(1)) others += cents(row.amount);
  } catch {
    others = null;
  }
  const firstAuto =
    autoFirst && others !== null && others <= total ? ((total - others) / 100).toFixed(2) : null;
  const shown = rows.map((r, i) => (i === 0 && autoFirst ? { ...r, amount: firstAuto ?? "" } : r));
  let remaining: number | null = total;
  try {
    for (const row of shown) remaining -= cents(row.amount);
  } catch {
    remaining = null;
  }
  const allocated = remaining === null ? null : total - remaining;

  function edit(key: number, field: keyof Omit<Draft, "key">, value: string) {
    if (field === "amount" && key === rows[0]?.key) setAutoFirst(false);
    setRows((current) => current.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
    setError("");
  }
  function fillRemaining() {
    if (remaining === null || remaining <= 0) return;
    const target = [...shown].reverse().find((r) => !r.amount.trim()) ?? shown.at(-1)!;
    const value = ((cents(target.amount) + remaining) / 100).toFixed(2);
    edit(target.key, "amount", value);
  }
  function remove(key: number) {
    if (key === rows[0]?.key && autoFirst) setAutoFirst(false);
    setRows((current) => current.filter((r) => r.key !== key));
  }
  function save(removeAll = false) {
    if (busy.current) return;
    let values: CategoryAllocation[];
    try {
      if (!removeAll && shown.length < 2) throw new Error("Use at least two category allocations");
      values = validateAllocations(
        removeAll
          ? []
          : shown.map((r) => ({
              category: r.category,
              amount_cents: allocationCents(r.amount),
              description: r.description,
            })),
        amount_cents,
      );
    } catch (e) {
      setError(splitError(e));
      return;
    }
    busy.current = true;
    start(async () => {
      try {
        const result = await setTransactionSplits(id, values, baseline.current, amount_cents);
        if (result.error) {
          setError(result.error);
          return;
        }
        baseline.current = result.allocations ?? values;
        onClose();
      } catch {
        setError("Could not save. Your allocations are still here; try again.");
      } finally {
        busy.current = false;
      }
    });
  }
  const over = remaining !== null && remaining < 0;
  return (
    <form
      className="card flex flex-col gap-3"
      aria-label="Category splits"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div>
        <h2 className="font-medium">Split transaction · {fmt(total)}</h2>
        <p className="mt-1 text-xs text-muted">
          Allocate the full amount. Bank details stay the same. Refunds and repayments follow these
          proportions unless a refund has its own split.
        </p>
      </div>
      <fieldset disabled={pending} className="flex min-w-0 flex-col gap-3">
        {shown.map((row, i) => (
          <div
            key={row.key}
            className="grid min-w-0 grid-cols-[minmax(0,1fr)_6.5rem_auto] items-end gap-2 border-b border-line pb-3"
          >
            <label className="label min-w-0">
              Category {i + 1}
              <CategoryInput
                autoFocus={
                  i === (allocations.length ? 0 : 1) &&
                  !globalThis.matchMedia?.("(pointer: coarse)").matches
                }
                value={row.category}
                onChange={(e) => edit(row.key, "category", e.target.value)}
                onPick={(v) => edit(row.key, "category", v)}
                required
                maxLength={200}
              />
            </label>
            <label className="label min-w-0">
              Amount {i + 1}
              <input
                value={row.amount}
                inputMode="decimal"
                onChange={(e) => edit(row.key, "amount", e.target.value)}
                required
                aria-describedby={i === 0 && autoFirst ? `${id}-rest` : undefined}
                className={`input ${i === 0 && autoFirst ? "text-muted" : ""}`}
              />
            </label>
            <button
              type="button"
              aria-label={`Remove allocation ${i + 1}`}
              onClick={() => remove(row.key)}
              className="btn px-2"
            >
              ×
            </button>
            {i === 0 && autoFirst && (
              <p id={`${id}-rest`} className="col-span-full -mt-1 text-xs text-muted">
                Takes whatever the other rows leave. Type an amount to set it yourself.
              </p>
            )}
            <label className="label col-span-full">
              Description {i + 1} (optional)
              <input
                value={row.description}
                onChange={(e) => edit(row.key, "description", e.target.value)}
                maxLength={2000}
                className="input"
              />
            </label>
          </div>
        ))}
        <button
          type="button"
          disabled={rows.length >= 100}
          className="ui-quiet-action w-fit"
          onClick={() =>
            setRows((current) => [
              ...current,
              { key: nextKey.current++, category: "", amount: "", description: "" },
            ])
          }
        >
          + Add category
        </button>
      </fieldset>
      <div className="flex flex-col gap-2">
        <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-card-2">
          <span
            className={`block h-full rounded-full transition-[width] duration-200 ${over ? "bg-rose-400" : remaining === 0 ? "bg-emerald-400" : "bg-accent"}`}
            style={{
              width: `${allocated === null ? 0 : Math.min(100, (allocated / total) * 100)}%`,
            }}
          />
        </span>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            aria-live="polite"
            className={`text-sm tabular-nums ${over ? "text-rose-400" : "text-muted"}`}
          >
            {remaining === null
              ? "Enter amounts with at most two decimal places"
              : over
                ? `${fmt(-remaining)} over allocated`
                : `${fmt(remaining)} remaining`}
          </p>
          {remaining !== null && remaining > 0 && (
            <button type="button" onClick={fillRemaining} className="ui-quiet-action">
              Fill remaining {fmt(remaining)}
            </button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-rose-400">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button disabled={pending} className="btn btn-primary">
          {pending ? "Saving…" : "Save split"}
        </button>
        <button type="button" disabled={pending} onClick={onClose} className="btn">
          Cancel
        </button>
        {allocations.length > 0 && (
          <button type="button" disabled={pending} onClick={() => save(true)} className="btn">
            Remove split
          </button>
        )}
      </div>
      {allocations.length > 0 && (
        <p className="text-xs text-muted">
          Removing the split restores {category || "Uncategorized"} as the single category.
        </p>
      )}
    </form>
  );
}

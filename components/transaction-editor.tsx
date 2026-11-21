"use client";
import { useState } from "react";
import { AutoForm } from "./auto-form";
import { CategorySplitEditor } from "./category-split-editor";
import { CategoryInput } from "./category-input";
import { updateTxn } from "@/app/actions";
import { fmt } from "@/lib/money";
import type { CategoryAllocation } from "@/lib/category-splits";
import type { Database } from "@/lib/database.types";

type Transaction = Pick<
  Database["public"]["Tables"]["transactions"]["Row"],
  "id" | "memo" | "amount_cents" | "date" | "account_id" | "category" | "note" | "spending_type"
>;
export function TransactionEditor({
  t,
  accounts,
  allocations,
  canSplit,
}: {
  t: Transaction;
  accounts: { id: string; name: string; hidden: boolean }[];
  allocations: CategoryAllocation[];
  canSplit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const id = t.id;
  const countsAs = (
    <div className="flex flex-col gap-2 pt-1">
      <label className="label">
        Counts as
        <select name="spending_type" defaultValue={t.spending_type} className="input">
          <option value="auto">Automatic</option>
          <option value="expense">
            {t.amount_cents > 0 ? "Spending credit (reduces spending)" : "Spending"}
          </option>
          <option value="income">Income (not spending)</option>
          <option value="transfer">Moving my own money or a card payment (not spending)</option>
        </select>
      </label>
      {t.amount_cents > 0 && (
        <p className="text-xs text-muted">
          Choose Income for paychecks or other income. Categorized money on Automatic reduces
          spending; Income never does.
        </p>
      )}
    </div>
  );
  return (
    <>
      <AutoForm key={id} action={updateTxn} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={id} />
        <label className="label">
          Name
          <input name="memo" defaultValue={t.memo} required className="input" />
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="label">
            Amount
            <input
              name="amount"
              defaultValue={(t.amount_cents / 100).toFixed(2)}
              inputMode="decimal"
              className="input"
            />
          </label>
          <label className="label">
            Date
            <input name="date" type="date" defaultValue={t.date} className="input" />
          </label>
        </div>
        {/* phones: Account and Category each get a full row, so the category field and its choices have room */}
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-2">
          <label className="label">
            Account
            <select name="account_id" defaultValue={t.account_id} className="input">
              {accounts
                .filter((a) => !a.hidden || a.id === t.account_id)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
          </label>
          <div className="label min-w-0">
            <label htmlFor={`category-${id}`}>Category</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="min-w-0 flex-1">
                {allocations.length ? (
                  <>
                    <input type="hidden" name="category" value={t.category ?? ""} />
                    <span className="input flex items-center text-sm">
                      Split across {allocations.length} categories
                    </span>
                  </>
                ) : (
                  <CategoryInput
                    id={`category-${id}`}
                    name="category"
                    defaultValue={t.category ?? ""}
                    placeholder="Choose or type"
                  />
                )}
              </div>
              {canSplit && (
                <button
                  type="button"
                  className="ui-quiet-action self-stretch"
                  onClick={() => setEditing(true)}
                >
                  {allocations.length ? "Edit split" : "Split categories"}
                </button>
              )}
            </div>
          </div>
        </div>
        {t.amount_cents > 0 && countsAs}
        <label className="label">
          Notes
          <textarea
            name="note"
            maxLength={300}
            defaultValue={t.note ?? ""}
            rows={3}
            placeholder="Who it was with, why, what it was for"
            className="input py-2"
          />
        </label>
        {t.amount_cents <= 0 && (
          <details>
            <summary className="ui-disclosure-summary list-none min-h-11 cursor-pointer text-sm text-accent">
              More options
            </summary>
            {countsAs}
          </details>
        )}
      </AutoForm>

      {allocations.length > 0 && !editing && (
        <div className="card text-sm" aria-label="Category allocations">
          {allocations.map((a, i) => (
            <p key={i} className="flex flex-wrap justify-between gap-x-3 py-1">
              <span>
                {a.category}
                {a.description && <span className="block text-xs text-muted">{a.description}</span>}
              </span>
              <span className="tabular-nums">{fmt(a.amount_cents)}</span>
            </p>
          ))}
        </div>
      )}
      {editing && (
        <CategorySplitEditor
          id={id}
          amount_cents={t.amount_cents}
          category={t.category}
          allocations={allocations}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}

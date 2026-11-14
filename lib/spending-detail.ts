import type { LedgerRow } from "@/components/transaction-rows";
import type { CategoryAllocation } from "./category-splits";

// What the Spending drill-down shows: every transaction in one top-level category for the period, loaded once, so the
// All / General / subcategory tabs filter in the browser instead of asking the server again.
export type SpendingDetail = {
  rows: LedgerRow[];
  moneyBack: {
    id: string;
    refund_of: string | null;
    memo: string;
    amount_cents: number;
    refund_kind: string | null;
  }[];
  paysBack: Record<string, string>;
  accountColors?: Record<string, string>;
  allocations: Record<string, CategoryAllocation[]>;
};

// The open drill-down, as kept in the URL:
//   category=Shopping                        every Shopping transaction (All)
//   category=Shopping:Electronics & Software one subcategory and anything under it
//   category=Shopping&exact=1                only transactions categorized exactly "Shopping" (General)
//   credits=1                                the transactions behind the Credits & refunds net total
export type Selection = { group: string; category: string; exact: boolean };

export const CREDITS_SELECTION: Selection = {
  group: "",
  category: "Credits & refunds",
  exact: false,
};

export function parseSelection(
  category: string | null | undefined,
  exact?: string | null,
  credits?: string | null,
): Selection | null {
  if (credits === "1") return CREDITS_SELECTION;
  if (!category) return null;
  const group = category.split(":")[0];
  if (!group) return null;
  return { group, category, exact: category === group && exact === "1" };
}
export const selectionQuery = (s: Selection): Record<string, string> =>
  !s.group
    ? { credits: "1" }
    : s.exact
      ? { category: s.category, exact: "1" }
      : { category: s.category };
export const inSelection = (category: string, s: Pick<Selection, "category" | "exact">) =>
  category === s.category || (!s.exact && category.startsWith(`${s.category}:`));
// The header total for a selection: the same categories inSelection shows rows for. undefined when none spent.
export const selectionTotal = (
  subs: { category: string; spent_cents: number }[],
  s: Pick<Selection, "category" | "exact">,
) => {
  const hit = subs.filter((x) => inSelection(x.category, s));
  return hit.length ? hit.reduce((t, x) => t + x.spent_cents, 0) : undefined;
};
export const inGroup = (category: string, group: string) =>
  category === group || category.startsWith(`${group}:`);
// Cache key for one group's rows: the same period, account and basis always show the same rows.
export const detailKey = (month: string, account: string, gross: boolean, group: string) =>
  JSON.stringify([month, account, gross, group]);

// Keep shared-expense arithmetic in the accounting entries, but show one editable purchase row.
export function combineSharedRows(rows: LedgerRow[]): LedgerRow[] {
  const key = (id: string, allocation: string | null | undefined) =>
    JSON.stringify([id, allocation ?? null]);
  const purchases = new Set(
    rows
      .filter((r) => r.entry_kind !== "external_share" && !r.refund_of)
      .map((r) => key(r.id, r.allocation_id)),
  );
  const shares = new Map<string, number>();
  for (const row of rows)
    if (row.entry_kind === "external_share") {
      const k = key(row.refund_of ?? row.id, row.allocation_id);
      if (purchases.has(k)) shares.set(k, (shares.get(k) ?? 0) + row.amount_cents);
    }
  return rows.flatMap((row) => {
    if (
      row.entry_kind === "external_share" &&
      purchases.has(key(row.refund_of ?? row.id, row.allocation_id))
    )
      return [];
    const share = !row.refund_of ? shares.get(key(row.id, row.allocation_id)) : undefined;
    return share === undefined
      ? [row]
      : [
          {
            ...row,
            amount_cents: row.amount_cents + share,
            shared_total_cents: -row.amount_cents,
            shared_others_cents: share,
          },
        ];
  });
}

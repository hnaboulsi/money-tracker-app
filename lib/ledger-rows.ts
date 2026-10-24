import { loadCategorySplits } from "./category-split-store";
import { must, type Db } from "./supabase";
import type { LedgerRow } from "@/components/transaction-rows";

// What every list of transactions shows (TransactionRows), and the linked money it needs, loaded the same way everywhere.
// memo:display_name = the clean name shown on screen; the stored memo stays the statement text (or the owner's rename).
const LEDGER_FIELDS =
  "id, date, amount_cents, memo:display_name, note, category, description, spending_type, refund_of, refund_kind, pending, stale, tags";
export const LEDGER_COLUMNS = `${LEDGER_FIELDS}, accounts(name)`;
// For sources that cannot embed accounts (the uncategorized view): add the account name yourself with withAccountNames.
export const LEDGER_PLAIN = `${LEDGER_FIELDS}, account_id`;
export const withAccountNames = <T extends { account_id: string }>(
  rows: T[],
  accounts: { id: string | null; name: string | null }[],
) => {
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  return rows.map((r) => ({ ...r, accounts: { name: names.get(r.account_id) ?? "" } }));
};

const chunks = <T>(xs: T[], n = 100) =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export async function linkedMoney(db: Db, rows: { id: string; refund_of?: string | null }[]) {
  const parentIds = [...new Set(rows.map((r) => r.refund_of).filter((x): x is string => !!x))];
  const [moneyBack, parents, allocations, accountColors] = await Promise.all([
    Promise.all(
      chunks(rows.map((r) => r.id)).map((ids) =>
        db
          .from("transactions")
          .select("id, refund_of, memo:display_name, amount_cents, refund_kind")
          .in("refund_of", ids)
          .then(must),
      ),
    ).then((x) => x.flat()),
    Promise.all(
      chunks(parentIds).map((ids) =>
        db.from("transactions").select("id, memo:display_name, category").in("id", ids).then(must),
      ),
    ).then((x) => x.flat()),
    loadCategorySplits(
      db,
      rows.map((r) => r.id),
    ),
    cardColors(db),
  ]);
  return {
    allocations,
    moneyBack,
    paysBack: Object.fromEntries(parents.map((p) => [p.id, p.memo])),
    parentCategory: Object.fromEntries(parents.map((p) => [p.id, p.category])) as Record<
      string,
      string | null
    >,
    accountColors,
  };
}

// Full ledger rows for the given ids, in the order given (the Spending drill-down knows ids, not rows).
export async function ledgerRowsById(db: Db, ids: string[]) {
  const rows: LedgerRow[] = (
    await Promise.all(
      chunks(ids).map((part) =>
        db.from("transactions").select(LEDGER_COLUMNS).in("id", part).then(must),
      ),
    )
  ).flat();
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is LedgerRow => !!r);
}

// Each credit card's color from the Cards page, by account name, for the small dot beside the account. Gray means no color was chosen.
export async function cardColors(db: Db) {
  const [accounts, cards] = await Promise.all([
    db.from("accounts").select("id, name").eq("kind", "credit").then(must),
    db.from("cards").select("account_id, color").then(must),
  ]);
  return Object.fromEntries(
    accounts.map((a) => [
      a.name,
      cards.find((c) => c.account_id === a.id)?.color ?? "var(--ui-gray)",
    ]),
  ) as Record<string, string>;
}

import { all, likeEscape, type Db } from "./supabase";
import { monthRange, spending } from "./spending";
import { spendingComposition } from "./spending-presentation";
import { ledgerRowsById, linkedMoney } from "./ledger-rows";
import { combineSharedRows, inGroup, type SpendingDetail } from "./spending-detail";

// One top-level category's spending entries for the period (same filters as the Spending totals: account, gross/net),
// as full ledger rows with their linked money. Used by the page for a deep link and by /api/spending/detail on a click.
export async function loadSpendingDetail(
  db: Db,
  month: string,
  group: string,
  account = "",
  gross = false,
): Promise<SpendingDetail> {
  const { start, end } = monthRange(month);
  const entries = group
    ? (
        await all((from, to) => {
          // like narrows the read to the group; inGroup then drops look-alikes ("Food" must not match "Foodstuffs")
          let q = db
            .from("spending_entries")
            .select(
              "id, entry_id, entry_kind, allocation_id, allocation_description, spent_cents, date, display_name, category, refund_of",
            )
            .gte("date", start)
            .lt("date", end)
            .like("category", `${likeEscape(group)}%`)
            .order("date", { ascending: false })
            .order("entry_id");
          if (account) q = q.eq("account_id", account);
          if (gross) q = q.gt("spent_cents", 0);
          return q.range(from, to);
        })
      ).filter((e) => inGroup(e.category, group))
    : await creditEntries();

  // Include charges offset by those credits so the rows reconcile to the displayed net total.
  async function creditEntries() {
    const period = await spending(db, month, account, gross);
    const categories = new Set(spendingComposition(period.groups).negative.map((g) => g.category));
    return period.entries.filter((e) => categories.has(e.category.split(":")[0]));
  }
  // the linked money depends only on ids the entries already carry, so it loads alongside the rows instead of after them
  const [ledger, linked] = await Promise.all([
    ledgerRowsById(db, [...new Set(entries.map((e) => e.id))]),
    linkedMoney(db, entries),
  ]);
  const walletIds = entries.filter((e) => e.entry_kind === "wallet_use").map((e) => e.id);
  const wallet = walletIds.length
    ? await all((f, t) =>
        db
          .from("travel_credit_uses")
          .select("id,credit_id,memo")
          .in("id", walletIds)
          .order("id")
          .range(f, t),
      )
    : [];
  const byId = new Map(ledger.map((t) => [t.id, t]));
  for (const u of wallet)
    byId.set(u.id, {
      id: u.id,
      date: "",
      memo: "",
      amount_cents: 0,
      category: null,
      note: u.memo,
      accounts: { name: "Gift card" },
      href: `/wallet#credit-${u.credit_id}`,
    });
  const rows = entries.flatMap((e) => {
    const source = byId.get(e.id);
    return source
      ? [
          {
            ...source,
            entry_id: e.entry_id,
            entry_kind: e.entry_kind,
            allocation_id: e.allocation_id,
            allocation_description: e.allocation_description,
            full_amount_cents: source.amount_cents,
            amount_cents: -e.spent_cents,
            date: e.date,
            memo: e.display_name,
            category: e.category,
            source_category: source.category,
            refund_of: e.refund_of,
          },
        ]
      : [];
  });
  return { rows: combineSharedRows(rows), ...linked };
}

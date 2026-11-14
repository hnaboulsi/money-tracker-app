import { all, allByIds, type Db } from "./supabase";
import { monthRange } from "./spending";
import { LEDGER_COLUMNS } from "./ledger-rows";

// UI and MCP use the same posted-income policy. Refunds and repayments never become income by sign alone.
// The part of a deposit linked in reimbursement_links pays back purchases, so it is not income.
export async function income(db: Db, month: string) {
  const { start, end } = monthRange(month);
  const rows = await all((f, t) =>
    db
      .from("transactions")
      .select(LEDGER_COLUMNS)
      .eq("spending_type", "income")
      .eq("pending", false)
      .eq("stale", false)
      .gte("date", start)
      .lt("date", end)
      .order("date", { ascending: false })
      .order("id")
      .range(f, t),
  );
  const links = await allByIds(
    rows.map((r) => r.id),
    (ids, f, t) =>
      db
        .from("reimbursement_links")
        .select("id, deposit_id, amount_cents")
        .in("deposit_id", ids)
        .order("id")
        .range(f, t),
  );
  const reimbursed = new Map<string, number>();
  for (const l of links)
    reimbursed.set(l.deposit_id, (reimbursed.get(l.deposit_id) ?? 0) + l.amount_cents);
  const entries = rows.map((r) => ({ ...r, reimbursed_cents: reimbursed.get(r.id) ?? 0 }));
  return {
    month,
    total_cents: entries.reduce((s, t) => s + t.amount_cents - t.reimbursed_cents, 0),
    entries,
  };
}

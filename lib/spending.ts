import { all, type Db } from "./supabase";

// "YYYY-MM" is one month; "YYYY" is the whole year.
export function monthRange(month: string) {
  if (
    !/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(month) ||
    Number(month.slice(0, 4)) < 1900 ||
    Number(month.slice(0, 4)) > 9998
  )
    throw new Error("Choose a valid month");
  if (month.length === 4) return { start: `${month}-01-01`, end: `${Number(month) + 1}-01-01` };
  const [year, m] = month.split("-").map(Number);
  return {
    start: `${month}-01`,
    end: `${m === 12 ? year + 1 : year}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`,
  };
}
// gross: only what was charged (money back left out); default net: purchases minus linked refunds, reimbursements and credits
export async function spending(db: Db, month: string, account?: string, gross = false) {
  const { start, end } = monthRange(month);
  const entries = await all((from, to) => {
    let q = db
      .from("spending_entries")
      .select("*")
      .gte("date", start)
      .lt("date", end)
      .order("date", { ascending: false })
      .order("entry_id");
    if (account) q = q.eq("account_id", account);
    if (gross) q = q.gt("spent_cents", 0);
    return q.range(from, to);
  });
  const totals = new Map<string, number>();
  for (const row of entries)
    totals.set(row.category, (totals.get(row.category) ?? 0) + row.spent_cents);
  // Quicken-style "Food & Dining:Coffee Shops" rolls up into "Food & Dining"
  const groups = new Map<
    string,
    { category: string; spent_cents: number; subs: { category: string; spent_cents: number }[] }
  >();
  for (const [category, spent_cents] of totals) {
    const g = groups.get(category.split(":")[0]) ?? {
      category: category.split(":")[0],
      spent_cents: 0,
      subs: [],
    };
    g.spent_cents += spent_cents;
    g.subs.push({ category, spent_cents });
    groups.set(g.category, g);
  }
  return {
    month,
    total_cents: entries.reduce((s, r) => s + r.spent_cents, 0),
    categories: [...totals]
      .map(([category, spent_cents]) => ({ category, spent_cents }))
      .sort((a, b) => b.spent_cents - a.spent_cents),
    groups: [...groups.values()]
      .map((g) => ({ ...g, subs: g.subs.sort((a, b) => b.spent_cents - a.spent_cents) }))
      .sort((a, b) => b.spent_cents - a.spent_cents),
    entries,
  };
}

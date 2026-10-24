import { reconcileShares } from "./iou-reconciliation";
import { addDays, today } from "./money";
import { all, likeEscape, must, type Db } from "./supabase";

// One purchase (or several together) with everything that pays it back. Only received money lowers the actual cost;
// expected credits and open IOUs only lower the projected cost.
export type Owed = {
  person: string;
  owed_cents: number;
  repaid_cents: number;
  status: string;
  person_id?: string;
  purchase_id?: string;
};
export type Breakdown = {
  original: number;
  credits: number;
  reimbursed: number;
  expected: number;
  owed_open: number;
  possible_overlap: number;
  people: (Owed & { open_cents: number })[];
  actual: number;
  projected: number | null;
  projected_min: number;
  projected_max: number;
};

export function breakdown(p: {
  purchases: { amount_cents: number }[];
  refunds: {
    amount_cents: number;
    refund_kind: string | null;
    refund_of?: string | null;
    link?: boolean;
  }[]; // posted rows with refund_of = one of the purchases, or reimbursement_links
  followups: { expected_cents: number; received_cents: number; closed: boolean }[];
  owed: Owed[]; // iou_status rows for the purchases
}): Breakdown {
  const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
  const original = -sum(p.purchases.map((x) => x.amount_cents));
  const linked = (kind: boolean) =>
    sum(
      p.refunds
        .filter((r) => (r.refund_kind === "reimbursement") === kind)
        .map((r) => r.amount_cents),
    );
  // one line per person: several purchases hold one IOU row each
  const merged = new Map<string, Owed & { open_cents: number }>();
  for (const o of p.owed) {
    const open = o.status === "paid" ? 0 : Math.max(o.owed_cents - o.repaid_cents, 0);
    const m = merged.get(o.person) ?? {
      person: o.person,
      person_id: o.person_id,
      owed_cents: 0,
      repaid_cents: 0,
      status: "paid",
      open_cents: 0,
    };
    m.owed_cents += o.owed_cents;
    m.repaid_cents += o.repaid_cents;
    m.open_cents += open;
    m.status = !m.open_cents ? "paid" : m.repaid_cents ? "partial" : "unpaid";
    merged.set(o.person, m);
  }
  const people = [...merged.values()];
  const reimbursed = linked(true) + sum(people.map((o) => o.repaid_cents));
  const owed_open = sum(people.map((o) => o.open_cents));
  // Money linked with refund_of may cover an open IOU on the same purchase, but doesn't say whose.
  // reimbursement_links can't: the database keeps them plus everyone's shares within the price.
  const byPurchase = new Map<string, number>();
  for (const o of p.owed) {
    const id = o.purchase_id ?? "";
    byPurchase.set(
      id,
      (byPurchase.get(id) ?? 0) +
        (o.status === "paid" ? 0 : Math.max(o.owed_cents - o.repaid_cents, 0)),
    );
  }
  const receipts = new Map<string, number>();
  for (const r of p.refunds.filter((r) => r.refund_kind === "reimbursement" && !r.link)) {
    const id = r.refund_of ?? "";
    receipts.set(id, (receipts.get(id) ?? 0) + Math.max(r.amount_cents, 0));
  }
  const possible_overlap = sum(
    [...byPurchase].map(([id, open]) => Math.min(open, receipts.get(id) ?? 0)),
  );
  const expected = sum(
    p.followups
      .filter((f) => !f.closed)
      .map((f) => Math.max(f.expected_cents - f.received_cents, 0)),
  );
  const credits = linked(false);
  const actual = original - credits - reimbursed;
  const projected_min = actual - expected - owed_open;
  const projected_max = projected_min + possible_overlap;
  return {
    original,
    credits,
    reimbursed,
    expected,
    owed_open,
    possible_overlap,
    people,
    actual,
    projected: possible_overlap ? null : projected_min,
    projected_min,
    projected_max,
  };
}

// Oldest purchase first, never more than is still open on each.
export function allocate(
  amount_cents: number,
  open: { purchase_id: string; open_cents: number }[],
) {
  const out: { purchase_id: string; amount_cents: number }[] = [];
  for (const o of open) {
    const a = Math.min(amount_cents, o.open_cents);
    if (a > 0) out.push({ purchase_id: o.purchase_id, amount_cents: a });
    amount_cents -= a;
  }
  return out;
}

export async function loadBreakdown(
  db: Db,
  ids: string[],
  extra: { amount_cents: number; refund_kind: string | null }[] = [],
) {
  const [purchases, refunds, links, followups, owed] = await Promise.all([
    db.from("transactions").select("amount_cents").in("id", ids).lt("amount_cents", 0).then(must),
    db
      .from("transactions")
      .select("amount_cents, refund_kind, refund_of")
      .in("refund_of", ids)
      .eq("pending", false)
      .eq("stale", false)
      .then(must),
    db
      .from("reimbursement_links")
      .select(
        "amount_cents, purchase_id, transactions!reimbursement_links_deposit_id_fkey!inner(pending, stale)",
      )
      .in("purchase_id", ids)
      .eq("transactions.pending", false)
      .eq("transactions.stale", false)
      .then(must),
    db
      .from("followup_status")
      .select("expected_cents, received_cents, closed")
      .in("purchase_id", ids)
      .then(must),
    db
      .from("iou_status")
      .select("person, person_id, purchase_id, owed_cents, repaid_cents, status")
      .in("purchase_id", ids)
      .then(must),
  ]);
  return breakdown({
    purchases,
    refunds: [
      ...refunds,
      ...links.map((l) => ({
        amount_cents: l.amount_cents,
        refund_kind: "reimbursement",
        refund_of: l.purchase_id,
        link: true,
      })),
      ...extra,
    ],
    followups: followups.map((f) => ({
      expected_cents: f.expected_cents ?? 0,
      received_cents: f.received_cents ?? 0,
      closed: !!f.closed,
    })),
    owed: owed.map((o) => ({
      person: o.person ?? "",
      person_id: o.person_id ?? undefined,
      purchase_id: o.purchase_id ?? undefined,
      owed_cents: o.owed_cents ?? 0,
      repaid_cents: o.repaid_cents ?? 0,
      status: o.status ?? "unpaid",
    })),
  });
}

// A person's purchases still open, oldest first (for a repayment's default split).
export async function matchingShares(db: Db, person: string) {
  const match = likeEscape(person.trim());
  const [ledger, shares] = await Promise.all([
    all((f, t) =>
      db
        .from("ious")
        .select("date, amount_cents, transaction_id, people!inner(name)")
        .ilike("people.name", match)
        .eq("pledge", false)
        .order("id")
        .range(f, t),
    ),
    all((f, t) =>
      db
        .from("iou_status")
        .select("purchase_id, owed_cents, repaid_cents")
        .ilike("person", match)
        .neq("status", "paid")
        .order("purchase_id")
        .range(f, t),
    ),
  ]);
  const balance = ledger.reduce((sum, e) => sum + e.amount_cents, 0);
  return { ...reconcileShares(ledger, shares, balance), balance };
}

export async function openFor(db: Db, person: string) {
  const { open: rows, ambiguous, balance } = await matchingShares(db, person);
  if (!rows.length || balance <= 0) return { purchases: [], ambiguous, balance };
  const txns = new Map(
    must(
      await db
        .from("transactions")
        .select("id, date, memo:display_name")
        .in(
          "id",
          rows.map((r) => r.purchase_id!),
        ),
    ).map((t) => [t.id, t]),
  );
  const purchases = rows
    .map((r) => ({
      purchase_id: r.purchase_id!,
      open_cents: (r.owed_cents ?? 0) - (r.repaid_cents ?? 0),
      date: txns.get(r.purchase_id!)?.date ?? "",
      memo: txns.get(r.purchase_id!)?.memo ?? "",
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { purchases, ambiguous, balance };
}

// Best guess at who sent a payment: their name in the bank text, else the person owed exactly this much, else nobody.
export function suggestPerson(
  p: { memo: string; description: string | null; amount_cents: number },
  open: { person: string; open_cents: number }[],
) {
  const text = `${p.memo} ${p.description ?? ""}`.toLowerCase();
  return (
    open.find((o) => text.includes(o.person.toLowerCase()))?.person ??
    open.find((o) => o.open_cents === p.amount_cents)?.person ??
    null
  );
}

export const NOT_REPAYMENT = "not a repayment";

// Money from a person-to-person app in the last 90 days with some of it not yet used as a repayment, and not dismissed. Suggestions only; you confirm.
export async function paymentsToMatch(db: Db) {
  const [rows, used, open] = await Promise.all([
    all((f, t) =>
      db
        .from("transactions")
        .select("id, date, memo:display_name, description, amount_cents")
        .gt("amount_cents", 0)
        .eq("pending", false)
        .eq("stale", false)
        .neq("spending_type", "income")
        .is("refund_of", null)
        .or(`tags.is.null,tags.not.cs.{"${NOT_REPAYMENT}"}`)
        .gte("date", addDays(today(), -90))
        .or(
          "search.ilike.%zelle%,search.ilike.%venmo%,search.ilike.%paypal%,search.ilike.%cash app%",
        )
        .order("date", { ascending: false })
        .order("id")
        .range(f, t),
    ),
    all((f, t) =>
      db
        .from("ious")
        .select("payment_id, transaction_id, amount_cents")
        .lt("amount_cents", 0)
        .order("id")
        .range(f, t),
    ),
    all((f, t) =>
      db
        .from("iou_status")
        .select("person, owed_cents, repaid_cents")
        .neq("status", "paid")
        .order("purchase_id")
        .order("person_id")
        .range(f, t),
    ),
  ]);
  const usedCents = new Map<string, number>();
  for (const u of used)
    for (const id of new Set([u.payment_id, u.transaction_id]))
      if (id) usedCents.set(id, (usedCents.get(id) ?? 0) - u.amount_cents);
  const byPerson = new Map<string, number>();
  for (const o of open)
    byPerson.set(
      o.person ?? "",
      (byPerson.get(o.person ?? "") ?? 0) + (o.owed_cents ?? 0) - (o.repaid_cents ?? 0),
    );
  const people = [...byPerson].map(([person, open_cents]) => ({ person, open_cents }));
  return rows
    .filter((r) => r.amount_cents > (usedCents.get(r.id) ?? 0))
    .slice(0, 50)
    .map((r) => ({
      id: r.id,
      date: r.date,
      memo: r.memo,
      description: r.description,
      amount_cents: r.amount_cents,
      unused_cents: r.amount_cents - (usedCents.get(r.id) ?? 0),
      suggested_person: suggestPerson(r, people),
    }));
}

// What an IOU-ledger row is, for the person page's Activity feed.
export function activityLabel(r: {
  is_settlement?: boolean;
  amount_cents: number;
  memo: string;
  payment_id: string | null;
  cash: boolean;
  pledge: boolean;
  transaction_id: string | null;
}) {
  if (r.pledge) return "Pledge";
  if (r.is_settlement) return "Paid";
  if (r.payment_id || r.cash) return r.cash ? "Repaid in cash" : "Repaid";
  if (r.memo === "Settled up") return "Settled up";
  return r.amount_cents > 0 ? "New IOU" : "Adjustment";
}

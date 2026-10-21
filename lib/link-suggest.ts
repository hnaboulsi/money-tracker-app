import { dayDiff } from "./money";
import { purchaseWindow } from "./match";
import { all, type Db } from "./supabase";

type Money = {
  date: string;
  memo: string;
  description?: string | null;
  amount_cents: number;
  account_id?: string | null;
};
export type LinkSuggestion = {
  purchase_id: string;
  memo: string;
  date: string;
  amount_cents: number;
  kind: "refund" | "credit" | "reimbursement";
};

// Words that say how money moved, not where it was spent ("Platinum Walmart" is a card credit for Walmart).
const NOISE = new Set([
  "PLATINUM",
  "CREDIT",
  "CREDITS",
  "REFUND",
  "RETURN",
  "STATEMENT",
  "PURCHASE",
  "PAYMENT",
  "ADJUSTMENT",
  "REVERSAL",
  "OFFER",
  "AMEX",
  "THE",
  "AND",
  "FOR",
  "COM",
  "WWW",
  "INC",
  "LLC",
  "POS",
  "DEBIT",
  "CARD",
  "ONLINE",
  "ZELLE",
  "VENMO",
  "PAYPAL",
  "FROM",
  "TRANSFER",
  "EPAY",
]);
const words = (m: Money) =>
  new Set(
    (`${m.memo} ${m.description ?? ""}`.toUpperCase().match(/[A-Z]{3,}/g) ?? []).filter(
      (w) => !NOISE.has(w),
    ),
  );

// Merchant words two transactions share; "TARGETCOM" and "TARGET" count, since bank text often runs words together.
export function merchantOverlap(a: Money, b: Money) {
  const other = [...words(b)];
  return [...words(a)].filter((x) =>
    other.some(
      (y) => x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x))),
    ),
  ).length;
}

// Purchases most likely paid back by this money: shared merchant words, then the same amount (or about double: you split it), then the nearest date.
export function rankPurchases<P extends Money>(credit: Money, purchases: P[]) {
  const amount = (p: P) =>
    -p.amount_cents === credit.amount_cents
      ? 0
      : Math.abs(-p.amount_cents - 2 * credit.amount_cents) <=
          Math.max(100, credit.amount_cents / 100)
        ? 1
        : 2;
  return purchases
    .map((p) => ({ p, shared: merchantOverlap(credit, p) }))
    .sort(
      (a, b) =>
        b.shared - a.shared ||
        amount(a.p) - amount(b.p) ||
        dayDiff(a.p.date, credit.date) - dayDiff(b.p.date, credit.date),
    );
}

// Same card: a card credit when the text says so, otherwise the merchant's refund. Another account: someone paid you back.
export const refundKind = (credit: Money, purchase: Money): LinkSuggestion["kind"] =>
  credit.account_id !== purchase.account_id
    ? "reimbursement"
    : /credit|platinum|statement|offer/i.test(`${credit.memo} ${credit.description ?? ""}`)
      ? "credit"
      : "refund";

// One suggestion per incoming row, only when a merchant matches (an amount alone is too weak to offer as one tap).
export async function linkSuggestions(
  db: Db,
  credits: (Money & { id: string; refund_of?: string | null })[],
): Promise<Record<string, LinkSuggestion>> {
  const open = credits.filter((c) => c.amount_cents > 0 && !c.refund_of);
  if (!open.length) return {};
  const dates = open.map((c) => c.date).sort();
  const from = purchaseWindow(dates[0], false).from,
    to = purchaseWindow(dates.at(-1)!, false).to;
  const [purchases, linked, reimbursed] = await Promise.all([
    all((f, t) =>
      db
        .from("transactions")
        .select("id, date, memo:display_name, description, amount_cents, account_id")
        .lt("amount_cents", 0)
        .neq("spending_type", "transfer")
        .gte("date", from)
        .lte("date", to)
        .order("id")
        .range(f, t),
    ),
    all((f, t) =>
      db
        .from("transactions")
        .select("refund_of, amount_cents")
        .not("refund_of", "is", null)
        .gte("date", from)
        .order("id")
        .range(f, t),
    ),
    all((f, t) =>
      db.from("reimbursement_links").select("purchase_id, amount_cents").order("id").range(f, t),
    ),
  ]);
  // a purchase already paid back in full (an earlier refund of the same item) is not a candidate
  const back = new Map<string, number>();
  for (const l of linked) back.set(l.refund_of!, (back.get(l.refund_of!) ?? 0) + l.amount_cents);
  for (const l of reimbursed)
    back.set(l.purchase_id, (back.get(l.purchase_id) ?? 0) + l.amount_cents);
  return Object.fromEntries(
    open.flatMap((c) => {
      const w = purchaseWindow(c.date, false);
      const [top] = rankPurchases(
        c,
        purchases.filter(
          (p) =>
            p.date >= w.from &&
            p.date <= w.to &&
            -p.amount_cents - (back.get(p.id) ?? 0) >= c.amount_cents,
        ),
      );
      return top?.shared
        ? [
            [
              c.id,
              {
                purchase_id: top.p.id,
                memo: top.p.memo,
                date: top.p.date,
                amount_cents: top.p.amount_cents,
                kind: refundKind(c, top.p),
              },
            ],
          ]
        : [];
    }),
  );
}

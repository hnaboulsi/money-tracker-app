import { all, type Db } from "./supabase";
import { addDays, today } from "./money";

// What a card has cost and returned. Net cost is the owner's "Credit Card Annual Fee" bucket for the card (fees, minus
// money received that offsets them); rows off the card's own account count when tagged with the card's name.
// Sign-up bonuses stay in points and are never turned into dollars here.
export const FEE_CATEGORY = "Credit Card Annual Fee";

type Card = {
  name: string;
  account_id: string | null;
  open_date: string | null;
  annual_fee_cents?: number | null;
  closed_on?: string | null;
  bonus_on: string | null;
  bonus_min_spend_cents: number | null;
  bonus_deadline: string | null;
};
type Txn = {
  id?: string;
  refund_of?: string | null;
  account_id: string;
  amount_cents: number;
  category: string | null;
  refund_kind: string | null;
  tags: string[] | null;
  spending_type: string | null;
  date: string;
};

export function cardValue(
  card: Card,
  txns: Txn[],
  travelCreditCents: number,
  spendRows: Txn[] = txns,
  now = today(),
) {
  const mine = (t: Txn) => t.account_id === card.account_id || !!t.tags?.includes(card.name);
  const net_cost_cents = -txns
    .filter((t) => t.category === FEE_CATEGORY && mine(t))
    .reduce((s, t) => s + t.amount_cents, 0);
  // A credit filed in the fee bucket is counted there, not again here.
  const statement = txns
    .filter(
      (t) =>
        t.account_id === card.account_id &&
        t.refund_kind === "credit" &&
        t.amount_cents > 0 &&
        t.category !== FEE_CATEGORY,
    )
    .reduce((s, t) => s + t.amount_cents, 0);
  // Minimum spend only while the bonus is still being earned: purchases on the card from opening to the deadline.
  const earning = !card.bonus_on && card.bonus_min_spend_cents != null && card.bonus_deadline;
  const purchases = earning
    ? spendRows.filter(
        (t) =>
          t.account_id === card.account_id &&
          t.amount_cents < 0 &&
          t.spending_type !== "transfer" &&
          t.category !== FEE_CATEGORY &&
          (!card.open_date || t.date >= card.open_date) &&
          t.date <= card.bonus_deadline!,
      )
    : [];
  const counted = new Set(purchases.map((t) => t.id));
  const refunded = spendRows.filter(
    (t) =>
      t.amount_cents > 0 &&
      t.refund_of &&
      counted.has(t.refund_of) &&
      t.refund_kind !== "reimbursement",
  );
  const spent_cents = earning
    ? -[...purchases, ...refunded].reduce((s, t) => s + t.amount_cents, 0)
    : null;
  // A stored annual fee with no fee charge in the last 13 months is probably missing from the bucket.
  const yearAgo = addDays(now, -396);
  const feeDue =
    !!card.annual_fee_cents &&
    !card.closed_on &&
    (!card.open_date || card.open_date <= addDays(now, -365)) &&
    !txns.some(
      (t) => t.category === FEE_CATEGORY && mine(t) && t.amount_cents < 0 && t.date >= yearAgo,
    );
  return {
    net_cost_cents,
    credits_cents: statement + travelCreditCents,
    spent_cents,
    fee_missing_cents: feeDue ? card.annual_fee_cents! : 0,
  };
}

const COLS =
  "id, date, memo:display_name, note, amount_cents, category, refund_kind, refund_of, tags, spending_type, account_id";

// Rows that make up card value: the fee bucket and statement credits, with split rows counting only their fee share,
// plus Wallet credit uses for credits that came from a card.
export async function loadCardCredits(supabase: Db) {
  const [rows, splits, credits, uses] = await Promise.all([
    all((f, t) =>
      supabase
        .from("transactions")
        .select(COLS)
        .or(`category.eq.${FEE_CATEGORY},refund_kind.eq.credit`)
        .eq("pending", false)
        .eq("stale", false)
        .order("id")
        .range(f, t),
    ),
    all((f, t) =>
      supabase
        .from("transaction_allocations")
        .select(`id, amount_cents, transactions!inner(${COLS})`)
        .eq("category", FEE_CATEGORY)
        .eq("transactions.pending", false)
        .eq("transactions.stale", false)
        .order("id")
        .range(f, t),
    ),
    all((f, t) =>
      supabase
        .from("travel_credits")
        .select("id, card_id, name, issuer")
        .not("card_id", "is", null)
        .order("id")
        .range(f, t),
    ),
    all((f, t) =>
      supabase
        .from("travel_credit_uses")
        .select("id, credit_id, amount_cents, used_on, memo")
        .order("used_on", { ascending: false })
        .order("id")
        .range(f, t),
    ),
  ]);
  // Allocations are positive, so they take the transaction's sign.
  const split = new Set(splits.map((a) => a.transactions.id));
  const feeShare = new Map<string, number>();
  for (const a of splits)
    feeShare.set(a.transactions.id, (feeShare.get(a.transactions.id) ?? 0) + a.amount_cents);
  const value = [
    ...rows
      .filter((t) => !split.has(t.id) || t.refund_kind === "credit")
      .map((t) =>
        split.has(t.id)
          ? {
              ...t,
              category: null,
              amount_cents: t.amount_cents - Math.sign(t.amount_cents) * feeShare.get(t.id)!,
            }
          : t,
      ),
    ...splits.map((a) => ({
      ...a.transactions,
      category: FEE_CATEGORY,
      amount_cents: Math.sign(a.transactions.amount_cents) * a.amount_cents,
    })),
  ];
  const byId = new Map(credits.map((c) => [c.id, c]));
  const travel = uses.flatMap((u) => {
    const c = byId.get(u.credit_id);
    return c ? [{ ...u, card_id: c.card_id!, credit: c.name || c.issuer }] : [];
  });
  return { rows: value, travel };
}

export async function loadCards(db: Db) {
  const [cards, credits] = await Promise.all([
    all((f, t) =>
      db
        .from("cards")
        .select("*")
        .order("closed_on", { nullsFirst: true })
        .order("name")
        .order("id")
        .range(f, t),
    ),
    loadCardCredits(db),
  ]);
  const earning = cards.filter(
    (c) => c.account_id && !c.bonus_on && c.bonus_min_spend_cents != null && c.bonus_deadline,
  );
  const spend = earning.length
    ? await all((f, t) =>
        db
          .from("transactions")
          .select(COLS)
          .in(
            "account_id",
            earning.map((c) => c.account_id!),
          )
          .or("amount_cents.lt.0,refund_of.not.is.null")
          .eq("pending", false)
          .eq("stale", false)
          .order("id")
          .range(f, t),
      )
    : [];
  return {
    credit_sections: cardCreditSections(cards, credits),
    cards: cards.map((c) => ({
      ...c,
      value: cardValue(
        c,
        credits.rows,
        credits.travel.filter((u) => u.card_id === c.id).reduce((s, u) => s + u.amount_cents, 0),
        spend,
      ),
    })),
    ...credits,
  };
}

// Fee text is the same owner-facing distinction used on Credits; no issuer terms are inferred.
export function cardCreditSections<
  C extends { id: string; name: string; account_id: string | null; closed_on: string | null },
>(cards: C[], credits: Awaited<ReturnType<typeof loadCardCredits>>) {
  const { rows, travel } = credits;
  const isFee = (t: (typeof rows)[number]) =>
    /annual fee|member(ship)? fee|renewal/i.test(`${t.memo} ${t.note ?? ""}`);
  const sum = (xs: { amount_cents: number }[]) => xs.reduce((s, x) => s + x.amount_cents, 0);
  return cards
    .map((c) => {
      const bucket = rows.filter(
        (t) =>
          t.category === FEE_CATEGORY &&
          (t.account_id === c.account_id || !!t.tags?.includes(c.name)),
      );
      const fees = bucket.filter(isFee),
        money = bucket.filter((t) => !isFee(t));
      const used = rows.filter(
        (t) =>
          t.category !== FEE_CATEGORY &&
          t.refund_kind === "credit" &&
          t.amount_cents > 0 &&
          t.account_id === c.account_id,
      );
      const uses = travel.filter((u) => u.card_id === c.id);
      return {
        c,
        fees,
        money,
        used,
        travel: uses,
        fees_net_cents: -sum(fees),
        cash_recovered_cents: sum(money),
        credits_redeemed_cents: sum(used) + sum(uses),
      };
    })
    .filter((s) => s.fees.length || s.money.length || s.used.length || s.travel.length);
}

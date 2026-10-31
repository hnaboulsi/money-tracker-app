import { fmtDate } from "./money";

// Trip math. Cash comes only from linked transactions, each counted once, so one charge for two flights is not doubled.
// Points and credits are reported beside cash, never added to it: a credit's money was spent when it was acquired.
type Trip = {
  id: string;
  starts_on: string | null;
  ends_on: string | null;
  cancelled: boolean;
  transaction_ids: string[];
};
type Flight = {
  id: string;
  status: string;
  transaction_ids: string[];
  cash_cents: number;
  extras_cents: number;
  points: number | null;
  program: string;
};
type Item = {
  id: string;
  transaction_id: string | null;
  cash_cents: number | null;
  points: number | null;
  program: string;
};
type Use = { id: string; flight_id: string | null; trip_id: string | null; amount_cents: number };
type Txn = {
  id: string;
  amount_cents: number;
  refund_of: string | null;
  refund_kind: string | null;
  stale: boolean;
  pending: boolean;
  externally_paid?: boolean;
};
type Iou = {
  is_settlement?: boolean;
  settlement_for?: string | null;
  person_id?: string;
  transaction_id: string | null;
  amount_cents: number;
  payment_id: string | null;
  pledge: boolean;
  cash?: boolean;
};

export const tripStatus = (t: Pick<Trip, "cancelled" | "starts_on" | "ends_on">, today: string) =>
  t.cancelled
    ? "cancelled"
    : (t.ends_on ?? t.starts_on ?? today) < today
      ? "completed"
      : "upcoming";

// Every transaction id the trip, its flights and its items point at.
export const linkedIds = (trip: Trip, flights: Flight[], items: Item[]) => [
  ...new Set([
    ...(trip.transaction_ids ?? []),
    ...flights.flatMap((f) => f.transaction_ids ?? []),
    ...items.flatMap((i) => (i.transaction_id ? [i.transaction_id] : [])),
  ]),
];

function bookingCharges<T extends Txn>(ids: Set<string>, txns: T[], ious: Iou[]) {
  const allocated = new Map<string, number>();
  for (const i of ious) {
    if (!i.is_settlement || !i.settlement_for || !i.transaction_id) continue;
    allocated.set(i.transaction_id, (allocated.get(i.transaction_id) ?? 0) + i.amount_cents);
  }
  // The allocated part follows the purchase it settles, even if the payment is also linked directly.
  return txns
    .filter((t) => !t.stale && !t.pending && ids.has(t.id) && t.amount_cents < 0)
    .map((t) => ({ ...t, amount_cents: Math.min(0, t.amount_cents + (allocated.get(t.id) ?? 0)) }))
    .filter((t) => t.amount_cents < 0);
}

// txns = the linked transactions plus anything linked back to them with refund_of; ious = IOUs on the linked transactions.
export function tripTotals(
  trip: Trip,
  flights: Flight[],
  items: Item[],
  uses: Use[],
  txns: Txn[],
  ious: Iou[],
) {
  const ids = new Set(linkedIds(trip, flights, items));
  const available = txns.filter(
    (t) => !t.stale && (ids.has(t.id) || (!!t.refund_of && ids.has(t.refund_of))),
  );
  const posted = available.filter((t) => !t.pending);
  const charges = bookingCharges(ids, posted, ious);
  const chargedIds = new Set(charges.map((t) => t.id));
  // A linked receipt remains a repayment/refund even when the owner also attached it directly to the trip.
  const back = posted.filter((t) => t.refund_of && chargedIds.has(t.refund_of));
  const refunds = back.filter((t) => t.refund_kind !== "reimbursement");
  const booking = [...charges, ...refunds].reduce((s, t) => s - t.amount_cents, 0);
  const externalIds = new Set(charges.filter((t) => t.externally_paid).map((t) => t.id));
  const external = [...charges, ...refunds]
    .filter((t) => externalIds.has(t.id) || (!!t.refund_of && externalIds.has(t.refund_of)))
    .reduce((s, t) => s - t.amount_cents, 0);
  const settled = ious
    .filter((i) => i.is_settlement && i.settlement_for && externalIds.has(i.settlement_for))
    .reduce((s, i) => s + i.amount_cents, 0);
  const cash = booking - external + settled;
  // With no IOUs on it, an externally paid charge counts fully as the owner's cost.
  const tracked = new Set(
    ious
      .filter(
        (i) =>
          !i.is_settlement && !i.pledge && !!i.transaction_id && externalIds.has(i.transaction_id),
      )
      .map((i) => i.transaction_id!),
  );
  const trackedExternal = [...charges, ...refunds]
    .filter((t) => tracked.has(t.id) || (!!t.refund_of && tracked.has(t.refund_of)))
    .reduce((s, t) => s - t.amount_cents, 0);
  const owedToPayers = ious
    .filter(
      (i) =>
        !i.is_settlement &&
        !i.pledge &&
        !i.payment_id &&
        !i.cash &&
        i.amount_cents < 0 &&
        !!i.transaction_id &&
        tracked.has(i.transaction_id),
    )
    .reduce((s, i) => s - i.amount_cents, 0);
  const mine = booking - trackedExternal + owedToPayers;

  // Payment IDs prove overlap. A reimbursement without one may come from the person who owes an IOU or from
  // someone else, so show the possible range instead of guessing.
  const shares = [...chargedIds].reduce(
    (s, id) => {
      const persons = new Map<string, number>();
      for (const i of ious.filter(
        (i) =>
          (i.settlement_for ?? i.transaction_id) === id && !i.pledge && !i.payment_id && !i.cash,
      )) {
        const key = i.person_id ?? "shared";
        persons.set(key, (persons.get(key) ?? 0) + i.amount_cents);
      }
      const owed = [...persons.values()].reduce((s, n) => s + Math.max(0, n), 0);
      const receipts = back.filter(
        (t) => t.refund_of === id && t.refund_kind === "reimbursement" && t.amount_cents > 0,
      );
      const reimbursed = receipts.reduce((x, t) => x + t.amount_cents, 0);
      const identified = Math.min(
        owed,
        receipts.reduce(
          (x, t) =>
            x +
            Math.min(
              t.amount_cents,
              ious
                .filter(
                  (i) =>
                    i.transaction_id === id &&
                    !i.pledge &&
                    i.payment_id === t.id &&
                    i.amount_cents < 0,
                )
                .reduce((y, i) => y - i.amount_cents, 0),
            ),
          0,
        ),
      );
      // A share already repaid by money not linked to this charge (another payment, or cash) can't be one of its reimbursements.
      const receiptIds = new Set(receipts.map((t) => t.id));
      const repaidElsewhere = ious
        .filter(
          (i) =>
            i.transaction_id === id &&
            !i.pledge &&
            i.amount_cents < 0 &&
            (i.cash || (i.payment_id && !receiptIds.has(i.payment_id))),
        )
        .reduce((x, i) => x - i.amount_cents, 0);
      const maxOthers = owed + reimbursed - identified;
      const minOthers =
        maxOthers -
        Math.min(Math.max(0, owed - identified - repaidElsewhere), reimbursed - identified);
      return { min: s.min + minOthers, max: s.max + maxOthers };
    },
    { min: 0, max: 0 },
  );

  // Cancelled bookings' points and credits normally go back to the program or a restored credit, so only live bookings count.
  const live = flights.filter((f) => f.status !== "cancelled");
  const liveIds = new Set(live.map((f) => f.id));
  const used = uses.filter((u) => (u.flight_id ? liveIds.has(u.flight_id) : u.trip_id === trip.id));

  const points: Record<string, number> = {};
  for (const r of [...live, ...items])
    if (r.points) points[r.program || "Points"] = (points[r.program || "Points"] ?? 0) + r.points;

  // Amounts typed on a flight or item with no linked charge: shown, never counted.
  const unverified =
    live
      .filter((f) => !f.transaction_ids.length)
      .reduce((s, f) => s + f.cash_cents + f.extras_cents, 0) +
    items.filter((i) => !i.transaction_id).reduce((s, i) => s + (i.cash_cents ?? 0), 0);

  return {
    linked: ids.size,
    posted: charges.length,
    pending: available.filter((t) => t.pending).length,
    missing: [...ids].filter((id) => !available.some((t) => t.id === id)).length, // linked ids whose transaction is gone or stale
    cash_cents: cash,
    booking_cents: booking,
    paid_by_others_cents: external,
    settled_cents: settled,
    others_cents: shares.min === shares.max ? shares.min : null,
    out_of_pocket_cents: shares.min === shares.max ? mine - shares.min : null,
    out_of_pocket_min_cents: mine - shares.max,
    out_of_pocket_max_cents: mine - shares.min,
    credits_cents: used.reduce((s, u) => s + u.amount_cents, 0),
    credit_uses: used,
    points,
    unverified_cents: unverified,
  };
}

export const tripDates = (t: { starts_on: string | null; ends_on: string | null }) => {
  const start = fmtDate(t.starts_on);
  if (!start) return "No dates yet";
  const end = t.ends_on && t.ends_on !== t.starts_on ? fmtDate(t.ends_on) : "";
  return end ? `${start} – ${end}` : start;
};

// The same charges and refunds tripTotals counts as cash, each with its card and posting date.
type Located = Txn & { date: string; accounts: { name: string } | null };
function cashRows(ids: string[], txns: Located[], ious: Iou[]) {
  const set = new Set(ids);
  const charges = bookingCharges(set, txns, ious).filter((t) => !t.externally_paid);
  const charged = new Set(charges.map((t) => t.id));
  return [
    ...charges,
    ...txns.filter(
      (t) =>
        !t.stale &&
        !t.pending &&
        t.refund_of &&
        charged.has(t.refund_of) &&
        t.refund_kind !== "reimbursement",
    ),
  ];
}
const sumBy = (rows: Located[], key: (t: Located) => string) => {
  const m = new Map<string, number>();
  for (const t of rows) m.set(key(t), (m.get(key(t)) ?? 0) - t.amount_cents);
  return m;
};
// Cash by card (refunds land on the card they came back to), biggest first.
export const cashByCard = (ids: string[], txns: Located[], ious: Iou[] = []) => {
  const accounts = new Map(txns.map((t) => [t.id, t]));
  const external = new Set(
    bookingCharges(new Set(ids), txns, ious)
      .filter((t) => t.externally_paid)
      .map((t) => t.id),
  );
  const totals = sumBy(cashRows(ids, txns, ious), (t) => t.accounts?.name || "Unknown account");
  for (const i of ious) {
    if (
      !i.is_settlement ||
      !i.settlement_for ||
      !external.has(i.settlement_for) ||
      !i.transaction_id
    )
      continue;
    const account = accounts.get(i.transaction_id)?.accounts?.name || "Repayments to others";
    totals.set(account, (totals.get(account) ?? 0) + i.amount_cents);
  }
  return [...totals].filter(([, c]) => c).sort((a, b) => b[1] - a[1]);
};

// Per person: what they owe on the trip's charges and what they have paid back (bank or cash repayments).
type PersonIou = Iou & { people: { name: string } | null };
export function sharesByPerson(ious: PersonIou[]) {
  const m = new Map<string, { owed: number; repaid: number }>();
  for (const i of ious) {
    if (i.pledge) continue;
    const p = m.get(i.people?.name ?? "Someone") ?? { owed: 0, repaid: 0 };
    if ((i.is_settlement || i.settlement_for) && !i.payment_id)
      p.repaid += Math.abs(i.amount_cents);
    else if (!i.payment_id && !i.cash) p.owed += i.amount_cents;
    else if (i.amount_cents < 0 && (i.payment_id || i.cash)) p.repaid -= i.amount_cents;
    m.set(i.people?.name ?? "Someone", p);
  }
  return [...m].filter(([, p]) => p.owed || p.repaid);
}

// A credit given back for a cancelled booking costs what the credit it replaced cost (a $100 credit bought for $80,
// used, returned as a new $100 credit, then used again, still costs $80). Follows from_flight_id back to the use on that flight.
type PricedCredit = {
  id: string;
  owner: string;
  cost_cents: number | null;
  amount_cents: number;
  from_flight_id: string | null;
};
export function creditPrice(
  c: PricedCredit | undefined,
  credits: PricedCredit[],
  uses: (Use & { credit_id: string })[],
  seen = new Set<string>(),
): PricedCredit | undefined {
  if (!c || c.cost_cents != null || !c.from_flight_id || seen.has(c.id))
    return c?.cost_cents != null ? c : undefined;
  // Several credits can have different owners and purchase prices. Without an explicit allocation of the
  // returned value, choosing one makes the price depend on row order. Keep the price unknown instead.
  const priorUses = uses.filter((u) => u.flight_id === c.from_flight_id);
  if (priorUses.length !== 1) return undefined;
  const prior = priorUses[0];
  const src = creditPrice(
    credits.find((x) => x.id === prior.credit_id),
    credits,
    uses,
    new Set([...seen, c.id]),
  );
  const cost = creditUseCost(prior.amount_cents, src);
  return src && cost != null ? { ...c, owner: src.owner, cost_cents: cost } : undefined;
}

// What a credit use really cost: its share of what the credit was bought for. null when the price is unknown.
export const creditUseCost = (
  use: number,
  credit: { cost_cents: number | null; amount_cents: number } | undefined,
) =>
  credit?.cost_cents == null || !credit.amount_cents
    ? null
    : Math.round((credit.cost_cents * use) / credit.amount_cents);

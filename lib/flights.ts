import { creditExpired } from "./wallet";

// Money math for the flight log. fare = ticket value however it was paid; cash = new money paid; refunded = cash back.
type FlightMoney = {
  id: string;
  status: string;
  cash_cents: number;
  fare_cents: number | null;
  refunded_cents: number;
};
type CreditMoney = {
  from_flight_id: string | null;
  kind: string;
  amount_cents: number;
  remaining_cents: number;
  expires_on: string | null;
  expiry_status?: string;
};

// Only these give back a cancelled ticket's value; goodwill, price-match or repricing credit is extra value, never a refund.
const RETURNS_VALUE = new Set(["cancellation", "restored"]);

// What a cancelled booking lost: its value (the fare, or the cash when no fare is recorded) less cash refunded and value
// returned as credit. Example: a $200 fare less a $150 eCredit is a $50 loss, not $200.
export function cancellationLoss(f: FlightMoney, credits: CreditMoney[]) {
  if (f.status !== "cancelled") return 0;
  const returned =
    f.refunded_cents +
    credits
      .filter((c) => c.from_flight_id === f.id && RETURNS_VALUE.has(c.kind))
      .reduce((s, c) => s + c.amount_cents, 0);
  return Math.max((f.fare_cents ?? f.cash_cents) - returned, 0);
}

// Credit that ran out unused is lost as well. It is counted here, once, and not again in the booking that issued it.
export const expiredCredit = (credits: CreditMoney[], today: string) =>
  credits
    .filter((c) => creditExpired(c, today) && c.remaining_cents > 0)
    .reduce((s, c) => s + c.remaining_cents, 0);

// Everything confirmed lost: cancelled bookings' losses plus credit that expired unused. Extra spent because of a credit is an estimate
// and are never part of this.
export const lostCents = (flights: FlightMoney[], credits: CreditMoney[], today: string) =>
  flights.reduce((s, f) => s + cancellationLoss(f, credits), 0) + expiredCredit(credits, today);

import { addDays } from "./money";
import { creditPeriod, type Period } from "./periods";
import { maybe, must, type Db } from "./supabase";

// Wallet math. One-time credits (travel_credit_status rows) and recurring card benefits are kept apart and never summed together.
type Credit = {
  id: string;
  remaining_cents: number;
  expires_on: string | null;
  expiry_status?: string;
};
type Use = {
  id: string;
  credit_id: string;
  amount_cents: number;
  used_on: string | null;
  created_at: string;
};

// used = nothing left; expired = past its date with value still on it (that value is lost).
export const creditExpired = (
  c: { expires_on: string | null; expiry_status?: string },
  today: string,
) => c.expiry_status === "expired" || (!!c.expires_on && c.expires_on < today);
export const creditState = (c: Credit, today: string) =>
  c.remaining_cents <= 0 ? "used" : creditExpired(c, today) ? "expired" : "active";

export function walletOverview<C extends Credit, U extends Use>(
  credits: C[],
  uses: U[],
  today: string,
  soonDays = 60,
) {
  const active = credits.filter((c) => creditState(c, today) === "active");
  const soon = addDays(today, soonDays);
  return {
    available_cents: active.reduce((s, c) => s + c.remaining_cents, 0),
    // Value with a known date still ahead of it; unknown and non-expiring credit is not "at risk".
    at_risk_cents: active
      .filter((c) => c.expires_on && c.expiry_status !== "no_expiration")
      .reduce((s, c) => s + c.remaining_cents, 0),
    expiring: active
      .filter((c) => c.expires_on && c.expires_on <= soon)
      .toSorted((a, b) => a.expires_on!.localeCompare(b.expires_on!)),
    recent: uses
      .toSorted((a, b) => (b.used_on ?? b.created_at).localeCompare(a.used_on ?? a.created_at))
      .slice(0, 5),
  };
}

// A card benefit's current period and what is left of it. Anniversary benefits reset on the card's open date.
export function benefitLeft(
  b: { id: string; amount_cents: number; period: string; resets: string },
  uses: { credit_id: string; date: string; amount_cents: number }[],
  openDate: string | null,
  today: string,
) {
  const { start, next } = creditPeriod(
    today,
    b.period as Period,
    b.resets as "calendar" | "anniversary",
    openDate,
  );
  const used = uses
    .filter((u) => u.credit_id === b.id && u.date >= start && u.date < next)
    .reduce((s, u) => s + u.amount_cents, 0);
  return { start, next, used_cents: used, left_cents: Math.max(b.amount_cents - used, 0) };
}

// What is left of a benefit in the period containing `day`; the app and MCP refuse a use above it.
export async function benefitRemaining(db: Db, creditId: string, day: string) {
  const b = maybe(
    await db
      .from("card_credits")
      .select("id, amount_cents, period, resets, cards(open_date)")
      .eq("id", creditId)
      .maybeSingle(),
  );
  if (!b) throw new Error("That benefit no longer exists");
  const uses = must(
    await db.from("credit_uses").select("credit_id, date, amount_cents").eq("credit_id", creditId),
  );
  return benefitLeft(b, uses, b.cards?.open_date ?? null, day).left_cents;
}

// Usable credit, one row per issuer (and kind of value): two travel credits from the same issuer show as one
// line that expands to each. Groups and credits run soonest known expiry first, so something about to
// expire is never buried under a larger balance; unknown or non-expiring credit goes last (unknown is unknown, not "never").
export function creditGroups<C extends Credit & { issuer: string; type: string }>(active: C[]) {
  const groups = new Map<
    string,
    { key: string; issuer: string; type: string; remaining_cents: number; credits: C[] }
  >();
  for (const c of active) {
    const key = `${c.type}:${c.issuer.trim().toLowerCase()}`;
    const g = groups.get(key) ?? {
      key,
      issuer: c.issuer.trim(),
      type: c.type,
      remaining_cents: 0,
      credits: [],
    };
    g.remaining_cents += c.remaining_cents;
    g.credits.push(c);
    groups.set(key, g);
  }
  const byExpiry = (a: { expires_on: string | null }, b: { expires_on: string | null }) =>
    (a.expires_on ?? "9999").localeCompare(b.expires_on ?? "9999");
  return [...groups.values()]
    .map((g) => {
      const credits = g.credits.toSorted(byExpiry);
      return {
        ...g,
        credits,
        expires_on: credits.find((c) => c.expires_on)?.expires_on ?? null,
        unknown_expiry: credits.filter((c) => !c.expires_on && c.expiry_status !== "no_expiration")
          .length,
      };
    })
    .toSorted((a, b) => byExpiry(a, b) || b.remaining_cents - a.remaining_cents);
}

import { all, type Db } from "./supabase";
import { addDays, dayDiff, fmtDate, today } from "./money";

// A subscription's charges are found by words from the bank text ("spotify, spotify usa"); the next charge is the last one
// plus a billing period, and a cancelled subscription ends there instead of renewing.
export const matchWords = (match: string) =>
  match
    .split(",")
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);

export const isCharge = (
  words: string[],
  t: { memo: string; description: string | null; amount_cents: number; spending_type?: string },
) =>
  t.amount_cents < 0 &&
  !["transfer", "income"].includes(t.spending_type ?? "auto") &&
  words.some((w) => `${t.memo} ${t.description ?? ""}`.toLowerCase().includes(w));

// A renewal costs about the current price or repeats one billing period apart (an older price); one-off purchases are neither.
export function renewals<T extends { date: string; amount_cents: number }>(
  sub: { amount_cents: number; interval: string },
  matches: T[],
) {
  const [min, max] = sub.interval === "yearly" ? [350, 380] : [25, 35];
  const nearPrice = (t: T) =>
    Math.abs(-t.amount_cents - sub.amount_cents) <= sub.amount_cents * 0.2;
  const repeats = (t: T) =>
    matches.some(
      (o) =>
        o !== t &&
        o.amount_cents === t.amount_cents &&
        dayDiff(o.date, t.date) >= min &&
        dayDiff(o.date, t.date) <= max,
    );
  return matches.filter((t) => nearPrice(t) || repeats(t));
}

// Same day next month or year, clamped to the month's last day (Jan 31 → Feb 28).
export function nextCharge(last: string, interval: string) {
  const [y, m, d] = last.split("-").map(Number);
  const [ny, nm] = interval === "yearly" ? [y + 1, m - 1] : [y + Math.floor(m / 12), m % 12];
  const days = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ny, nm, Math.min(d, days))).toISOString().slice(0, 10);
}

export function renewalLabel(
  r: { cancelled: boolean; ended: boolean; next: string | null },
  now: string,
) {
  if (r.cancelled) return r.ended || !r.next ? "Cancelled" : `Cancelled · ends ${fmtDate(r.next)}`;
  const days = r.next ? Math.round((Date.parse(r.next) - Date.parse(now)) / 864e5) : null;
  return days == null
    ? "No charges found yet"
    : days < 0
      ? "Renewal date passed"
      : days === 0
        ? "Renews today"
        : `Renews in ${days} days`;
}

export async function loadSubscriptions(db: Db) {
  const subs = await all((f, t) =>
    db
      .from("subscriptions")
      .select("id,name,amount_cents,interval,match,cancelled_on")
      .order("name")
      .order("id")
      .range(f, t),
  );
  const words = [...new Set(subs.flatMap((s) => matchWords(s.match)))]
    .map((w) => w.replace(/[,()%*\\]/g, ""))
    .filter(Boolean);
  const found = words.length
    ? await all((f, t) =>
        db
          .from("transactions")
          .select(
            "id, date, memo:display_name, description, amount_cents, spending_type, accounts(name)",
          )
          .lt("amount_cents", 0)
          .eq("pending", false)
          .eq("stale", false)
          .gte("date", addDays(today(), -730))
          .or(
            words
              .flatMap((w) => [`description.ilike.%${w}%`, `display_name.ilike.%${w}%`])
              .join(","),
          )
          .order("date", { ascending: false })
          .order("id")
          .range(f, t),
      )
    : [];
  const rows = subs.map((s) => {
    const charges = renewals(
      s,
      found.filter((t) => isCharge(matchWords(s.match), t)),
    );
    const next = charges.length ? nextCharge(charges[0].date, s.interval) : null;
    return { s, charges, next, ended: !!s.cancelled_on && (!next || next <= today()) };
  });
  const active = rows.filter((r) => !r.s.cancelled_on);
  const annual = active.reduce(
    (sum, { s }) => sum + s.amount_cents * (s.interval === "monthly" ? 12 : 1),
    0,
  );
  return { rows, active, annual };
}

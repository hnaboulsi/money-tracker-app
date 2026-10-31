import { timingSafeEqual } from "node:crypto";
import { serviceDb, must } from "@/lib/supabase";
import { paymentWorkflow } from "@/lib/payments";
import { fmt } from "@/lib/money";

// Subscribed-calendar feed: /api/calendar/<CALENDAR_TOKEN>.ics
// The secret is in the URL because calendar apps cannot sign in. Change CALENDAR_TOKEN if it leaks: the feed shows card
// names, fee and payment dates, points balances and credits about to expire.
export async function GET(_: Request, { params }: RouteContext<"/api/calendar/[file]">) {
  const token = (await params).file.replace(/\.ics$/, "");
  const want = process.env.CALENDAR_TOKEN ?? "";
  const received = Buffer.from(token),
    expected = Buffer.from(want);
  if (!want || received.length !== expected.length || !timingSafeEqual(received, expected))
    return new Response("Not found", { status: 404 });

  const db = serviceDb();
  const [cards, programs, credits, payments] = await Promise.all([
    db
      .from("cards")
      .select("id, name, annual_fee_cents, fee_date, open_date")
      .is("closed_on", null)
      .then(must),
    db
      .from("points_programs")
      .select("id, name, balance, expires_on")
      .not("expires_on", "is", null)
      .then(must),
    // usable_cents is 0 once the date passes or the credit is marked expired; remaining_cents is nominal.
    db
      .from("travel_credit_status")
      .select("id, issuer, type, usable_cents, expires_on")
      .not("expires_on", "is", null)
      .gt("usable_cents", 0)
      .then(must),
    paymentWorkflow(db),
  ]);
  const ev: string[] = [];
  // one line per field: a newline in a card or program name would end the field early and break the event
  const esc = (t: string) => t.replace(/[\r\n]+/g, " ").replace(/[,;\\]/g, "\\$&");
  const add = (uid: string, date: string, summary: string, alarms: number[], rrule?: string) =>
    ev.push(
      [
        "BEGIN:VEVENT",
        `UID:${uid}@money`,
        `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
        `DTSTART;VALUE=DATE:${date.replace(/-/g, "")}`,
        `SUMMARY:${esc(summary)}`,
        ...(rrule ? [rrule] : []),
        ...alarms.flatMap((d) => [
          "BEGIN:VALARM",
          "ACTION:DISPLAY",
          `DESCRIPTION:${esc(summary)}`,
          `TRIGGER:-P${d}D`,
          "END:VALARM",
        ]),
        "END:VEVENT",
      ].join("\r\n"),
    );

  for (const c of cards) {
    if (c.fee_date && c.annual_fee_cents != null)
      add(
        `fee-${c.id}`,
        c.fee_date,
        `${c.name} annual fee ${fmt(c.annual_fee_cents)}`,
        [30, 7],
        "RRULE:FREQ=YEARLY",
      );
  }
  for (const p of programs)
    add(
      `points-${p.id}`,
      p.expires_on!,
      `${p.name} points expire (${p.balance.toLocaleString("en-US")})`,
      [60, 14],
    );
  const creditLabel: Record<string, string> = {
    travel: "travel credit",
    gift_card: "gift card",
    store_credit: "store credit",
    promo: "promo credit",
  };
  for (const c of credits)
    add(
      `credit-${c.id}`,
      c.expires_on!,
      `${c.issuer} ${creditLabel[c.type] ?? "credit"} expires (${fmt(c.usable_cents)} left)`,
      [60, 14],
    );

  // estimated from the last entered statement; the morning alarm is the cue to enter the new one
  for (const u of payments.upcoming)
    add(
      `close-${u.account_id}-${u.closes_on}`,
      u.closes_on,
      `${u.account_name} statement closes (estimate)`,
      [0],
    );
  for (const s of [...payments.unresolved, ...payments.current].filter(
    (s) => s.remaining_cents > 0,
  ))
    add(
      `statement-${s.id}`,
      s.due_on,
      `${s.account_name} statement payment due${s.latest ? "" : " (older statement; check with the card issuer)"}`,
      [7, 2],
    );

  const body = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//money//EN",
    "X-WR-CALNAME:Money",
    ...ev,
    "END:VCALENDAR",
  ].join("\r\n");
  return new Response(body + "\r\n", {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store" },
  });
}

import Link from "next/link";
import { PageHeader, GroupedList, Row, IconTile, Ledger, SegmentedControl } from "@/components/ui";
import { LazyDetails, AddPanel, EditPanel, OverflowMenu } from "@/components/disclosure";
import { airlineDisplay, routeDisplay } from "@/lib/flight-display";
import { db, must } from "@/lib/supabase";
import { fmt, fmtDate, today } from "@/lib/money";
import { lostCents } from "@/lib/flights";
import { OWNER_NAME } from "@/lib/owner";
import { Form } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { deleteFlight, saveFlight, setFlightTrip } from "@/app/actions";
import type { Database } from "@/lib/database.types";

type Flight = Database["public"]["Tables"]["flights"]["Row"];
const n = (x: number) => x.toLocaleString("en-US");
const CABINS = {
  economy: "Economy",
  premium_economy: "Premium economy",
  business: "Business",
  first: "First",
} as const;
export const CREDIT_KINDS = {
  cancellation: "From a cancellation",
  restored: "Restored to the account",
  repricing: "Fare drop / repricing",
  goodwill: "Goodwill",
  price_match: "Price match",
  purchased: "Bought",
  gift: "Received as a gift",
  return: "From a return",
  promo: "Promotion or reward",
  other: "Other",
} as const;
export const flightLabel = (f?: Flight | null) =>
  f ? `${f.route} · ${fmtDate(f.date)}${f.refs ? ` · ${f.refs}` : ""}` : "";
export const dollars = (c: number | null | undefined) => (c == null ? "" : (c / 100).toFixed(2));

export function FlightPicker({
  name,
  flights,
  value,
  except,
}: {
  name: string;
  flights: Flight[];
  value?: string | null;
  except?: string;
}) {
  return (
    <select name={name} defaultValue={value ?? ""} className="input">
      <option value="">None</option>
      {flights
        .filter((f) => f.id !== except)
        .map((f) => (
          <option key={f.id} value={f.id}>
            {flightLabel(f)}
          </option>
        ))}
    </select>
  );
}

function Fields({ f, flights }: { f?: Flight; flights: Flight[] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="label">
        Date
        <input
          name="date"
          type="date"
          required
          defaultValue={f?.date ?? today()}
          className="input"
        />
      </label>
      <label className="label">
        Status
        <select name="status" defaultValue={f?.status ?? "flown"} className="input">
          <option value="flown">Flown / booked</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </label>
      <label className="label">
        Route
        <input
          name="route"
          required
          defaultValue={f?.route}
          placeholder="DEN-BOS"
          className="input"
        />
      </label>
      <label className="label">
        Airline
        <input name="airlines" defaultValue={f?.airlines} className="input" />
      </label>
      <label className="label">
        Points program
        <input
          name="program"
          list="programs"
          defaultValue={f?.program}
          placeholder="United MileagePlus, Delta SkyMiles…"
          className="input"
        />
      </label>
      <label className="label">
        Points
        <input name="points" inputMode="numeric" defaultValue={f?.points ?? ""} className="input" />
      </label>
      <label className="label">
        Fare (ticket value)
        <input
          name="fare"
          inputMode="decimal"
          defaultValue={dollars(f?.fare_cents)}
          placeholder="incl. credits used"
          className="input"
        />
      </label>
      <label className="label">
        Paid (card or cash)
        <input
          name="cash"
          inputMode="decimal"
          defaultValue={f ? dollars(f.cash_cents) : ""}
          className="input"
        />
      </label>
      <label className="label">
        Bags & seats
        <input
          name="extras"
          inputMode="decimal"
          defaultValue={f?.extras_cents ? dollars(f.extras_cents) : ""}
          className="input"
        />
      </label>
      <label className="label">
        Cash refunded
        <input
          name="refunded"
          inputMode="decimal"
          defaultValue={f?.refunded_cents ? dollars(f.refunded_cents) : ""}
          className="input"
        />
      </label>
      <label className="label col-span-2">
        My cost
        <input
          name="my_cost"
          inputMode="decimal"
          defaultValue={dollars(f?.my_cost_cents)}
          placeholder="if others paid part, or credit was bought for less"
          className="input"
        />
      </label>
      <label className="label">
        Cabin
        <select name="cabin" defaultValue={f?.cabin ?? ""} className="input">
          <option value="">Not set</option>
          {Object.entries(CABINS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="label">
        Passengers
        <input name="passengers" defaultValue={f?.passengers ?? OWNER_NAME} className="input" />
      </label>
      <label className="label col-span-2">
        Rebooked from (this booking replaced it)
        <FlightPicker
          name="rebooked_from"
          flights={flights}
          value={f?.rebooked_from}
          except={f?.id}
        />
      </label>
      <label className="label col-span-2">
        Confirmation
        <input name="refs" defaultValue={f?.refs} className="input" />
      </label>
      <label className="label col-span-2">
        Notes on credits used
        <input name="credits_used" defaultValue={f?.credits_used} className="input" />
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="needs_review" defaultChecked={f?.needs_review ?? false} />{" "}
        Still to check{" "}
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="hotel" defaultChecked={f?.kind === "hotel"} /> Hotel stay (not
        a flight)
      </label>
      <label className="label col-span-2">
        Notes
        <textarea name="memo" rows={2} defaultValue={f?.memo} className="input" />
      </label>
    </div>
  );
}

export async function FlightsLedger({
  status,
  program = "",
  flight,
}: {
  status: "upcoming" | "flown" | "cancelled" | "review" | "auto";
  program?: string;
  flight?: string;
}) {
  const supabase = await db();
  const [all, credits, uses, tripList] = await Promise.all([
    supabase.from("flights").select("*").order("date", { ascending: false }).then(must),
    supabase
      .from("travel_credit_status")
      .select("*")
      .eq("type", "travel")
      .order("created_at")
      .then(must),
    supabase.from("travel_credit_uses").select("*").order("used_on").order("created_at").then(must),
    supabase
      .from("trips")
      .select("id,name,starts_on")
      .order("starts_on", { ascending: false, nullsFirst: true })
      .then(must),
  ]);
  const now = today(),
    byId = new Map(all.map((f) => [f.id, f])),
    flown = all.filter((f) => f.status === "flown" && f.date <= now),
    booked = all.filter((f) => f.status === "flown" && f.date > now).toReversed(),
    cancelled = all.filter((f) => f.status === "cancelled"),
    trips = flown.filter((f) => f.kind === "flight"),
    lost = lostCents(cancelled, credits, now);
  const linked = flight ? byId.get(flight) : undefined;
  const selected = linked
    ? linked.status === "cancelled"
      ? "cancelled"
      : linked.date > now
        ? "upcoming"
        : "flown"
    : status === "auto"
      ? booked.length
        ? "upcoming"
        : "flown"
      : status;
  const rows = (
    selected === "upcoming"
      ? booked
      : selected === "flown"
        ? flown
        : selected === "cancelled"
          ? cancelled
          : all.filter((f) => f.needs_review)
  ).filter((f) => !program || f.program === program);
  const years = [...new Set(rows.map((f) => f.date.slice(0, 4)))].sort().reverse();
  const row = (f: Flight) => {
    const route = routeDisplay(f.route),
      airline = airlineDisplay(f.airlines),
      funded = uses.filter((u) => u.flight_id === f.id),
      issued = credits.filter((c) => c.from_flight_id === f.id),
      credit =
        f.fare_cents != null
          ? Math.max(0, f.fare_cents - f.cash_cents)
          : funded.length
            ? funded.reduce((s, u) => s + u.amount_cents, 0)
            : null;
    const sources = [
      ...new Set(
        funded.map((u) => {
          const c = credits.find((c) => c.id === u.credit_id);
          return c
            ? `${c.issuer}${c.from_flight_id ? ` · ${byId.get(c.from_flight_id)?.route ?? "Earlier booking"}` : ""}`
            : "Recorded credit";
        }),
      ),
    ].join(" · ");
    return (
      <LazyDetails
        key={f.id}
        id={`flight-${f.id}`}
        defaultOpen={linked?.id === f.id}
        summary={
          <Row
            tile={<IconTile name={airline} kind="flight" />}
            title={route.title}
            subtitle={`${fmtDate(f.date)} · ${airline}${f.cabin ? ` · ${CABINS[f.cabin as keyof typeof CABINS] ?? f.cabin}` : ""}${route.roundTrip ? " · round trip" : ""}`}
            value={fmt(f.cash_cents)}
            caption={f.points ? `${n(f.points)} ${f.program}` : undefined}
            trailing
          />
        }
      >
        <EditPanel
          form={
            <>
              <AutoForm manual action={saveFlight} className="ui-form">
                <input type="hidden" name="id" value={f.id} />
                <Fields f={f} flights={all} />
              </AutoForm>
              <AutoForm manual action={setFlightTrip}>
                <input type="hidden" name="flight_id" value={f.id} />
                <label className="label">
                  Trip
                  <select name="trip_id" defaultValue={f.trip_id ?? ""} className="input">
                    <option value="">Not in a trip</option>
                    {tripList.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              </AutoForm>
            </>
          }
          actions={
            <OverflowMenu>
              <Form action={deleteFlight}>
                <input type="hidden" name="id" value={f.id} />
                <button className="ui-destructive">Delete flight (restorable from Archive)</button>
              </Form>
            </OverflowMenu>
          }
        >
          <Ledger
            items={[
              ...(f.fare_cents == null ? [] : [{ label: "Fare", cents: f.fare_cents }]),
              ...(credit == null
                ? []
                : [
                    {
                      label: "Credit or points used",
                      cents: credit,
                      note: sources || f.credits_used || undefined,
                    },
                  ]),
              { label: "Paid", cents: f.cash_cents },
              ...(f.extras_cents ? [{ label: "Bags & seats", cents: f.extras_cents }] : []),
              ...(f.refunded_cents ? [{ label: "Refunded", cents: -f.refunded_cents }] : []),
              ...(f.my_cost_cents != null &&
              f.my_cost_cents !== f.cash_cents + f.extras_cents - f.refunded_cents
                ? [{ label: "My cost", cents: f.my_cost_cents }]
                : []),
              ...(issued.length
                ? [
                    {
                      label: "Credit issued",
                      cents: issued.reduce((s, c) => s + c.amount_cents, 0),
                      note: [...new Set(issued.map((c) => c.issuer))].join(" · "),
                    },
                  ]
                : []),
            ]}
          />
          {f.refs && <p className="ui-caption">Confirmation: {f.refs}</p>}
          {f.rebooked_from && (
            <p className="ui-caption">Rebooked from {flightLabel(byId.get(f.rebooked_from))}</p>
          )}
          {all
            .filter((x) => x.rebooked_from === f.id)
            .map((x) => (
              <p key={x.id} className="ui-caption">
                Rebooked as {flightLabel(x)}
              </p>
            ))}
          {f.memo && <p className="ui-secondary">{f.memo}</p>}
          {f.trip_id && (
            <Link href={`/trips/${f.trip_id}`} className="ui-text-link">
              Open trip
            </Link>
          )}
        </EditPanel>
      </LazyDetails>
    );
  };
  return (
    <section className="ui-flight-section">
      <PageHeader
        title="Flights"
        actions={
          <AddPanel label="+ Add flight">
            <Form closeOnSuccess action={saveFlight} className="ui-form">
              <Fields flights={all} />
              <button className="ui-button ui-button-primary">Add flight</button>
            </Form>
          </AddPanel>
        }
      />
      <div className="ui-card ui-stat-grid">
        {[
          ["Bookings flown", String(trips.length)],
          ["Points redeemed", n(trips.reduce((s, f) => s + (f.points ?? 0), 0))],
          ["Cash paid", fmt(trips.reduce((s, f) => s + f.cash_cents + f.extras_cents, 0))],
          ["Lost to cancellations", fmt(lost)],
        ].map(([label, value]) => (
          <div key={label}>
            <span className="ui-secondary">{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <SegmentedControl
        label="Flights"
        options={[
          ["upcoming", "Upcoming"],
          ["flown", "Flown"],
          ["cancelled", "Cancelled"],
          ["review", "To check"],
        ].map(([value, text]) => ({
          label: text,
          href: `/points?${new URLSearchParams({ status: value, ...(program ? { program } : {}) })}`,
          selected: selected === value,
        }))}
      />
      {selected === "upcoming" ? (
        <GroupedList title="Upcoming">
          {rows.length ? rows.map(row) : <Row title="No upcoming flights" />}
        </GroupedList>
      ) : (
        years.map((year) => (
          <GroupedList title={year} key={year}>
            {rows.filter((f) => f.date.startsWith(year)).map(row)}
          </GroupedList>
        ))
      )}
      {!rows.length && selected !== "upcoming" && <p className="ui-caption">No flights here.</p>}
    </section>
  );
}

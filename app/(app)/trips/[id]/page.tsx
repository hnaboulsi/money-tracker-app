import { AddPanel, LazyDetails } from "@/components/disclosure";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Accordion } from "@/components/accordion";
import { Form } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { db, likeEscape, must } from "@/lib/supabase";
import { fmt, fmtDate, today } from "@/lib/money";
import {
  cashByCard,
  creditPrice,
  creditUseCost,
  sharesByPerson,
  tripDates,
  tripStatus,
} from "@/lib/trips";
import {
  removeRecord,
  saveTrip,
  saveTripItem,
  setFlightTrip,
  setTripTransaction,
} from "@/app/actions";
import { dollars } from "../../points/flights-ledger";
import { loadTrip } from "@/lib/trip-load";
import type { Database } from "@/lib/database.types";

type Item = Database["public"]["Tables"]["trip_items"]["Row"];
const KINDS = {
  hotel: "Hotel",
  car: "Rental car",
  train: "Train",
  activity: "Activity",
  other: "Other",
} as const;
const n = (x: number) => x.toLocaleString("en-US");
const day = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
const STATUS = {
  upcoming: "text-accent",
  completed: "text-muted",
  cancelled: "text-rose-400",
} as const;

function ItemFields({
  i,
  tripId,
  charges,
}: {
  i?: Item;
  tripId: string;
  charges: { id: string; label: string }[];
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <input type="hidden" name="trip_id" value={tripId} />
      <label className="label">
        Kind
        <select name="kind" defaultValue={i?.kind ?? "hotel"} className="input">
          {Object.entries(KINDS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="label">
        Title
        <input
          name="title"
          required
          defaultValue={i?.title}
          placeholder="Hotel name, car company…"
          className="input"
        />
      </label>
      <label className="label">
        Starts
        <input
          name="starts_on"
          type="date"
          required
          defaultValue={i?.starts_on}
          className="input"
        />
      </label>
      <label className="label">
        Time
        <input
          name="start_time"
          type="time"
          defaultValue={i?.start_time?.slice(0, 5) ?? ""}
          className="input"
        />
      </label>
      <label className="label col-span-2">
        Ends
        <input name="ends_on" type="date" defaultValue={i?.ends_on ?? ""} className="input" />
      </label>
      <label className="label col-span-2">
        Confirmation
        <input name="confirmation" defaultValue={i?.confirmation} className="input" />
      </label>
      <label className="label col-span-2">
        Address
        <input name="address" defaultValue={i?.address} className="input" />
      </label>
      <label className="label">
        Cost
        <input
          name="cash"
          inputMode="decimal"
          defaultValue={dollars(i?.cash_cents)}
          placeholder="As booked"
          className="input"
        />
      </label>
      <label className="label">
        Points
        <input name="points" inputMode="numeric" defaultValue={i?.points ?? ""} className="input" />
      </label>
      <label className="label">
        Points program
        <input name="program" defaultValue={i?.program} className="input" />
      </label>
      <label className="label">
        Paid by charge
        <select name="transaction_id" defaultValue={i?.transaction_id ?? ""} className="input">
          <option value="">Not linked</option>
          {charges.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label className="label col-span-2">
        Notes
        <textarea name="memo" rows={2} defaultValue={i?.memo} className="input py-2" />
      </label>
    </div>
  );
}

type Charge = {
  id: string;
  date: string;
  memo: string;
  amount_cents: number;
  pending: boolean;
  note: string | null;
  accounts: { name: string } | null;
};
// One linked charge: opens the transaction; card, note and the flight or booking it came through underneath.
function ChargeRow({ t, via }: { t: Charge; via?: string }) {
  if (!t.date) return <span className="min-w-0 flex-1 truncate ui-attention">{t.memo}</span>;
  return (
    <Link href={`/t/${t.id}`} className="ui-linked-row min-w-0 flex-1">
      <span className="min-w-0 flex-1">
        <span className="block truncate">
          {t.memo}{" "}
          <span className="text-xs text-muted">
            · {fmtDate(t.date)}
            {t.pending && " · Pending"}
          </span>
        </span>
        <span className="block truncate text-xs text-muted">
          {[t.accounts?.name, t.note, via].filter(Boolean).join(" · ")}
        </span>
      </span>
      <span className="text-sm tabular-nums">{fmt(-t.amount_cents)}</span>
    </Link>
  );
}

// One trip: a day-by-day itinerary of its flights (from the flight log) and manual items, then what it cost.
export default async function TripPage({ params, searchParams }: PageProps<"/trips/[id]">) {
  const { id } = await params;
  const { q = "" } = (await searchParams) as { q?: string };
  const supabase = await db();
  const detail = await loadTrip(supabase, id);
  if (!detail) notFound();
  const { trip, flights, items, uses, ids, txns, ious, totals } = detail;
  const [unassigned, credits, found] = await Promise.all([
    supabase
      .from("flights")
      .select("id, date, route, refs")
      .is("trip_id", null)
      .order("date", { ascending: false })
      .limit(60)
      .then(must),
    supabase
      .from("travel_credits")
      .select("id, issuer, name, owner, kind, cost_cents, amount_cents, from_flight_id")
      .then(must),
    q.trim()
      ? supabase
          .from("transactions")
          .select("id, date, memo:display_name, amount_cents, pending, accounts(name)")
          .ilike("search", `%${likeEscape(q.trim())}%`)
          .order("date", { ascending: false })
          .limit(20)
          .then(must)
      : [],
  ]);
  const now = today();
  const status = tripStatus(trip, now);
  const chargeById = (x: string) =>
    txns.find((t) => t.id === x) ?? {
      id: x,
      date: "",
      memo: "Deleted or missing charge",
      amount_cents: 0,
      pending: false,
      note: null,
      accounts: null,
    };
  const own = trip.transaction_ids.map(chargeById);
  // charges linked on the trip's flights (edited in the flight log), so the list matches what the totals count
  const via = [
    ...flights.flatMap((f) =>
      f.transaction_ids.map((x) => ({
        x,
        via: `${f.route}${f.status === "cancelled" ? " · cancelled" : ""}`,
      })),
    ),
    ...items.flatMap((i) => (i.transaction_id ? [{ x: i.transaction_id, via: i.title }] : [])),
  ].filter(({ x }) => !trip.transaction_ids.includes(x));
  // one row per charge, like the totals: a charge paying for two flights names both
  const viaFlights = [...Map.groupBy(via, (v) => v.x)].map(([x, vs]) => ({
    ...chargeById(x),
    flight: vs.map((v) => v.via).join(", "),
  }));
  const byCard = cashByCard(ids, txns, ious),
    people = sharesByPerson(ious);
  const creditOf = (useId: string) =>
    credits.find((x) => x.id === uses.find((y) => y.id === useId)?.credit_id);
  const bought = totals.credit_uses.flatMap((u) => {
    const c = creditPrice(creditOf(u.id), credits, uses),
      cost = creditUseCost(u.amount_cents, c);
    return c && cost != null && c.owner
      ? [{ id: u.id, who: c.owner, value: u.amount_cents, cost }]
      : [];
  });
  const charges = txns
    .filter((t) => ids.includes(t.id))
    .map((t) => ({ id: t.id, label: `${t.memo} · ${fmtDate(t.date)} · ${fmt(-t.amount_cents)}` }));

  // flights and items on one timeline, by day then time (flights have no time, so they lead their day)
  // the itinerary is what was actually taken; cancelled or replaced bookings are listed apart, folded away
  const taken = flights.filter((f) => f.status !== "cancelled"),
    dropped = flights.filter((f) => f.status === "cancelled");
  const entries = [
    ...taken.map((f) => ({
      key: f.id,
      date: f.date,
      time: "",
      flight: f,
      item: null as Item | null,
    })),
    ...items.map((i) => ({
      key: i.id,
      date: i.starts_on,
      time: i.start_time ?? "",
      flight: null,
      item: i,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const days = [...new Set(entries.map((e) => e.date))];
  const unlinkedCosts = [
    ...taken
      .filter((f) => !f.transaction_ids.length && f.cash_cents + f.extras_cents > 0)
      .map((f) => ({ id: f.id, label: f.route, amount: f.cash_cents + f.extras_cents })),
    ...items
      .filter((i) => !i.transaction_id && (i.cash_cents ?? 0) > 0)
      .map((i) => ({ id: i.id, label: i.title, amount: i.cash_cents ?? 0 })),
  ];
  const pointsText = Object.entries(totals.points)
    .map(([p, x]) => `${n(x)} ${p}`)
    .join(" · ");

  return (
    <div className="ui-page">
      <header>
        <h1 className="h1 mb-0">{trip.name}</h1>
        <p className="text-sm text-muted">
          {[trip.destination !== trip.name && trip.destination, tripDates(trip)]
            .filter(Boolean)
            .join(" · ")}{" "}
          · <span className={STATUS[status]}>{status}</span>
        </p>
        {trip.memo && <p className="mt-2 whitespace-pre-wrap text-sm text-muted">{trip.memo}</p>}
        <LazyDetails
          className="mt-2"
          summary={<>Edit trip</>}
          summaryClassName="min-h-11 cursor-pointer text-sm text-accent"
        >
          <AutoForm action={saveTrip} className="mt-2 grid grid-cols-2 gap-2">
            <input type="hidden" name="id" value={trip.id} />
            <label className="label col-span-2">
              Name
              <input name="name" required defaultValue={trip.name} className="input" />
            </label>
            <label className="label col-span-2">
              Destination
              <input name="destination" defaultValue={trip.destination} className="input" />
            </label>
            <label className="label">
              Starts
              <input
                name="starts_on"
                type="date"
                defaultValue={trip.starts_on ?? ""}
                className="input"
              />
            </label>
            <label className="label">
              Ends
              <input
                name="ends_on"
                type="date"
                defaultValue={trip.ends_on ?? ""}
                className="input"
              />
            </label>
            <label className="label col-span-2">
              Notes
              <textarea name="memo" rows={2} defaultValue={trip.memo} className="input py-2" />
            </label>
            <label className="col-span-2 flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" name="cancelled" defaultChecked={trip.cancelled} /> Trip
              cancelled
            </label>
          </AutoForm>
          <Form action={removeRecord} className="mt-2">
            <input type="hidden" name="table" value="trips" />
            <input type="hidden" name="id" value={trip.id} />
            <input type="hidden" name="next" value="/trips" />
            <button className="btn-danger">
              Delete trip (flights stay in the flight log; restorable from Archive)
            </button>
          </Form>
        </LazyDetails>
      </header>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="h2 !mb-0">Itinerary</h2>
          <div className="ui-actions">
            {!!unassigned.length && (
              <AddPanel label="+ Attach flight">
                <Form closeOnSuccess action={setFlightTrip} className="flex flex-col gap-2">
                  <input type="hidden" name="trip_id" value={trip.id} />
                  <label className="label">
                    Flight from the flight log
                    <select name="flight_id" required className="input">
                      {unassigned.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.route} · {fmtDate(f.date)}
                          {f.refs ? ` · ${f.refs}` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className="btn btn-primary">Attach flight</button>
                </Form>
              </AddPanel>
            )}
            <AddPanel label="+ Add booking">
              <Form closeOnSuccess action={saveTripItem} className="flex flex-col gap-2">
                <ItemFields tripId={trip.id} charges={charges} />
                <button className="btn btn-primary">Add booking</button>
              </Form>
            </AddPanel>
          </div>
        </div>
        {!entries.length && (
          <p className="empty">
            Nothing on the itinerary yet. Attach a flight, or add a hotel, car, train or activity.
          </p>
        )}
        <Accordion>
          {days.map((d) => (
            <div key={d} className="flex flex-col gap-2">
              <h3 className="px-1 text-xs font-medium text-muted">{day(d)}</h3>
              <ol className="group-list">
                {entries
                  .filter((e) => e.date === d)
                  .map(({ key, flight: f, item: i }) => (
                    <li key={key}>
                      <LazyDetails
                        accordion
                        summary={
                          <>
                            <span className="badge mt-0.5 min-w-12 shrink-0 text-center">
                              {f
                                ? f.kind === "hotel"
                                  ? "Hotel"
                                  : "Flight"
                                : KINDS[i!.kind as keyof typeof KINDS]}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block break-words font-medium">
                                {f ? `${f.route}${f.airlines ? ` · ${f.airlines}` : ""}` : i!.title}
                              </span>
                              <span className="block break-words text-xs text-muted">
                                {f
                                  ? [
                                      f.refs,
                                      f.points ? `${n(f.points)} ${f.program}` : "",
                                      f.status === "cancelled" ? "cancelled" : "",
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")
                                  : [
                                      i!.start_time?.slice(0, 5),
                                      i!.ends_on &&
                                        i!.ends_on !== i!.starts_on &&
                                        `until ${day(i!.ends_on)}`,
                                      i!.confirmation,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                              </span>
                            </span>
                            {(f ? f.cash_cents : i!.cash_cents) != null && (
                              <span className="text-right text-sm tabular-nums text-muted">
                                {fmt((f ? f.cash_cents + f.extras_cents : i!.cash_cents) ?? 0)}
                              </span>
                            )}
                          </>
                        }
                        summaryClassName="flex cursor-pointer list-none items-start gap-3"
                      >
                        {f ? (
                          <div className="mt-3 flex flex-col gap-2 text-sm">
                            {f.memo && <p className="whitespace-pre-line text-muted">{f.memo}</p>}
                            <p className="text-muted">
                              {f.transaction_ids.length
                                ? `${f.transaction_ids.length} linked charge${f.transaction_ids.length === 1 ? "" : "s"}`
                                : "No linked charge, so its cost is not counted"}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-6">
                              <Link href="/points" className="ui-text-link">
                                Edit in flight log
                              </Link>
                              <Form action={setFlightTrip}>
                                <input type="hidden" name="flight_id" value={f.id} />
                                <input type="hidden" name="trip_id" value="" />
                                <button className="btn-danger">Remove from trip</button>
                              </Form>
                            </div>
                          </div>
                        ) : (
                          <>
                            {i!.address && (
                              <p className="mt-3 text-sm">
                                <a
                                  className="text-accent"
                                  href={`https://maps.apple.com/?q=${encodeURIComponent(i!.address)}`}
                                >
                                  {i!.address}
                                </a>
                              </p>
                            )}
                            {i!.memo && (
                              <p className="mt-2 whitespace-pre-line text-sm text-muted">
                                {i!.memo}
                              </p>
                            )}
                            <LazyDetails
                              className="mt-2"
                              summary={<>Edit</>}
                              summaryClassName="min-h-11 cursor-pointer text-sm text-accent"
                            >
                              <AutoForm action={saveTripItem} className="mt-2 flex flex-col gap-2">
                                <input type="hidden" name="id" value={i!.id} />
                                <ItemFields i={i!} tripId={trip.id} charges={charges} />
                              </AutoForm>
                              <Form action={removeRecord} className="mt-2">
                                <input type="hidden" name="table" value="trip_items" />
                                <input type="hidden" name="id" value={i!.id} />
                                <button className="btn-danger">
                                  Delete (restorable from Archive)
                                </button>
                              </Form>
                            </LazyDetails>
                          </>
                        )}
                      </LazyDetails>
                    </li>
                  ))}
              </ol>
            </div>
          ))}
        </Accordion>
        {!!dropped.length && (
          <LazyDetails
            summary={<>Cancelled or replaced bookings ({dropped.length})</>}
            summaryClassName="min-h-11 cursor-pointer text-sm text-muted"
          >
            <ul className="group-list mt-1">
              {dropped.map((f) => (
                <li key={f.id} className="group-row items-start">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {f.route}
                      {f.airlines && f.airlines !== "—" ? ` · ${f.airlines}` : ""}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {fmtDate(f.date)} · {f.refs}
                    </span>
                    {f.memo && <span className="mt-1 block text-xs text-muted">{f.memo}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </LazyDetails>
        )}
      </section>

      <LazyDetails
        className="flex flex-col gap-2"
        summary={<>Linked charges ({own.length + viaFlights.length})</>}
        summaryClassName="min-h-11 cursor-pointer font-medium"
      >
        <p className="mb-2 text-xs text-muted">
          Hotel, car, meals and other charges for this trip. Charges linked on its flights and
          bookings are listed after them.
        </p>
        {!!own.length && (
          <div className="group-list">
            {own.map((t) => (
              <div key={t.id} className="group-row justify-between gap-2">
                <ChargeRow t={t} />
                <Form action={setTripTransaction}>
                  <input type="hidden" name="trip_id" value={trip.id} />
                  <input type="hidden" name="transaction_id" value={t.id} />
                  <input type="hidden" name="remove" value="1" />
                  <button className="btn" aria-label={`Unlink ${t.memo}`}>
                    ×
                  </button>
                </Form>
              </div>
            ))}
          </div>
        )}
        {!!viaFlights.length && (
          <>
            <h3 className="mt-2 text-xs font-medium text-muted">Through flights and bookings</h3>
            <div className="group-list">
              {viaFlights.map((t) => (
                <div key={t.id} className="group-row justify-between gap-2">
                  <ChargeRow t={t} via={t.flight} />
                </div>
              ))}
            </div>
            <p className="text-xs text-muted">
              Linked on a flight or booking; change them there or in the{" "}
              <Link href="/points" className="text-accent">
                flight log
              </Link>
              .
            </p>
          </>
        )}
        <form className="mt-3 flex gap-2">
          <input
            name="q"
            defaultValue={q}
            placeholder="Find a charge to link"
            aria-label="Find a charge to link"
            className="input flex-1"
          />
          <button className="btn">Search</button>
        </form>
        {!!found.length && (
          <div className="group-list">
            {found
              .filter((t) => !ids.includes(t.id))
              .map((t) => (
                <Form
                  key={t.id}
                  action={setTripTransaction}
                  className="group-row justify-between gap-2"
                >
                  <input type="hidden" name="trip_id" value={trip.id} />
                  <input type="hidden" name="transaction_id" value={t.id} />
                  <span className="min-w-0 flex-1 truncate">
                    {t.memo}{" "}
                    <span className="text-xs text-muted">
                      · {fmtDate(t.date)}
                      {t.accounts?.name && ` · ${t.accounts.name}`}
                      {t.pending && " · Pending"}
                    </span>
                  </span>
                  <span className="text-sm tabular-nums">{fmt(-t.amount_cents)}</span>
                  <button className="btn">Link</button>
                </Form>
              ))}
          </div>
        )}
      </LazyDetails>

      <section className="card flex flex-col gap-3">
        <h2 className="font-medium">What this trip cost</h2>
        {totals.linked ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            {totals.paid_by_others_cents > 0 && (
              <div>
                <dt className="text-muted">Paid by others</dt>
                <dd className="text-lg font-semibold tabular-nums">
                  {fmt(totals.paid_by_others_cents)}
                </dd>
                <dd className="text-xs text-muted">
                  Booking value; repayments are tracked in IOUs
                </dd>
              </div>
            )}
            <div>
              <dt className="text-muted">Cash paid</dt>
              <dd className="text-lg font-semibold tabular-nums">{fmt(totals.cash_cents)}</dd>
              <dd className="text-xs text-muted">
                {totals.posted} posted charge{totals.posted === 1 ? "" : "s"}, net of posted refunds
                {totals.settled_cents ? ` · ${fmt(totals.settled_cents)} repaid to others` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Points used</dt>
              <dd className="text-lg font-semibold tabular-nums">{pointsText || "None"}</dd>
            </div>
            <div>
              <dt className="text-muted">Credits used</dt>
              <dd className="text-lg font-semibold tabular-nums">{fmt(totals.credits_cents)}</dd>
              <dd className="text-xs text-muted">paid for when you got them, not added to cash</dd>
            </div>
            <div>
              <dt className="text-muted">My share after money back</dt>
              <dd className="text-lg font-semibold tabular-nums">
                {totals.out_of_pocket_cents === null
                  ? `${fmt(totals.out_of_pocket_min_cents)} – ${fmt(totals.out_of_pocket_max_cents)}`
                  : fmt(totals.out_of_pocket_cents)}
              </dd>
              <dd className="text-xs text-muted">
                {totals.out_of_pocket_cents === null
                  ? "Some reimbursements may overlap IOUs; link repayments to identify whose share they cover."
                  : totals.others_cents
                    ? `after ${fmt(totals.others_cents)} others owe or repaid`
                    : "no one else paid a share"}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-muted">
            No charges linked yet, so cash and out-of-pocket are unknown.
            {pointsText && ` Points used: ${pointsText}.`}
            {totals.credits_cents ? ` Credits used: ${fmt(totals.credits_cents)}.` : ""}
          </p>
        )}
        {unlinkedCosts.length > 0 && (
          <details className="text-xs text-muted">
            <summary className="list-none min-h-11 flex items-center cursor-pointer">
              {unlinkedCosts.length} itinerary cost{unlinkedCosts.length === 1 ? "" : "s"} with no
              linked payment
              <span aria-hidden="true" className="disclosure-indicator" />
            </summary>
            <ul>
              {unlinkedCosts.map((c) => (
                <li key={c.id}>
                  {c.label} · {fmt(c.amount)}
                </li>
              ))}
            </ul>
          </details>
        )}
        {totals.pending > 0 && (
          <p className="text-xs ui-attention">
            {totals.pending} pending linked transaction{totals.pending === 1 ? " is" : "s are"}{" "}
            excluded until posted.
          </p>
        )}
        {totals.missing > 0 && (
          <p className="text-xs ui-attention">
            {totals.missing} linked charge{totals.missing === 1 ? " is" : "s are"} deleted or
            dropped by the bank, and not counted.
          </p>
        )}
        {!!totals.credit_uses.length && (
          <ul className="text-xs text-muted">
            {totals.credit_uses.map((u) => {
              const c = creditOf(u.id),
                cost = creditUseCost(u.amount_cents, creditPrice(c, credits, uses));
              return (
                <li key={u.id}>
                  {fmt(u.amount_cents)} from {c?.name || c?.issuer || "a credit"}
                  {cost != null &&
                    ` · cost you ${fmt(cost)} · ${cost <= u.amount_cents ? `saved ${fmt(u.amount_cents - cost)}` : `${fmt(cost - u.amount_cents)} more than face value`}`}
                </li>
              );
            })}
          </ul>
        )}
        {byCard.length > 1 && (
          <p className="text-xs text-muted">
            By card: {byCard.map(([card, c]) => `${card} ${fmt(c)}`).join(" · ")}
          </p>
        )}
      </section>

      {(!!people.length || !!bought.length) && (
        <section className="card flex flex-col gap-2">
          <h2 className="font-medium">Who paid what</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {people.map(([name, p]) => (
              <li key={name} className="flex justify-between gap-2">
                <span>{name}</span>
                <span className="text-muted tabular-nums">
                  {p.owed < 0 ? `You owe ${fmt(-p.owed)}` : `owes ${fmt(p.owed)}`}
                  {p.owed > 0 || p.repaid ? ` · repaid ${fmt(p.repaid)}` : ""}
                  {(p.owed > 0 || p.repaid) && Math.abs(p.owed) > p.repaid
                    ? ` · ${fmt(Math.abs(p.owed) - p.repaid)} left`
                    : ""}
                </span>
              </li>
            ))}
            {bought.map((b) => (
              <li key={b.id} className="flex justify-between gap-2">
                <span>{b.who}</span>
                <span className="text-muted tabular-nums">
                  sold you {fmt(b.value)} of credit for {fmt(b.cost)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

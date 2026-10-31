import { Form } from "@/components/form";
import { saveTrip } from "@/app/actions";
import { db, must } from "@/lib/supabase";
import { today, fmt } from "@/lib/money";
import { tripStatus } from "@/lib/trips";
import { tripListCosts } from "@/lib/trip-list";
import { compactDateRange } from "@/lib/display";
import { PageHeader, GroupedList, Row, IconTile, StatusPill } from "@/components/ui";
import { AddPanel, LazyDetails } from "@/components/disclosure";

export default async function Trips() {
  const supabase = await db();
  const [trips, flights, items] = await Promise.all([
    supabase.from("trips").select("*").order("starts_on").then(must),
    supabase.from("flights").select("*").not("trip_id", "is", null).then(must),
    supabase.from("trip_items").select("*").then(must),
  ]);
  const costs = await tripListCosts(supabase, trips, flights, items);
  const now = today();
  const upcoming = trips.filter((t) => tripStatus(t, now) === "upcoming");
  const past = [...trips.filter((t) => tripStatus(t, now) === "completed")].reverse();
  const cancelled = trips.filter((t) => t.cancelled);
  const row = (t: (typeof trips)[number]) => {
    const f = flights.filter((f) => f.trip_id === t.id);
    const i = items.filter((i) => i.trip_id === t.id);
    const counts = new Map<string, number>();
    for (const x of [...f, ...i]) counts.set(x.kind, (counts.get(x.kind) ?? 0) + 1);
    const n = [...counts].map(([kind, n]) => `${n} ${kind}${n === 1 ? "" : "s"}`).join(" · ");
    const total = costs.get(t.id)!;
    const estimated = total.unverified_cents !== 0 || total.missing > 0 || total.pending > 0;
    const days = t.starts_on
      ? Math.round((Date.parse(t.starts_on) - Date.parse(now)) / 86400000)
      : null;
    return (
      <Row
        key={t.id}
        tile={<IconTile name={t.destination || t.name} kind="trip" />}
        title={t.destination || t.name}
        subtitle={`${compactDateRange(t.starts_on, t.ends_on)}${t.destination ? ` · ${t.destination}` : ""}`}
        note={n || undefined}
        value={
          total.posted
            ? total.out_of_pocket_cents === null
              ? `${fmt(total.out_of_pocket_min_cents)} – ${fmt(total.out_of_pocket_max_cents)}`
              : fmt(total.out_of_pocket_cents)
            : total.unverified_cents
              ? fmt(total.unverified_cents)
              : undefined
        }
        caption={
          <>
            {estimated && <span>Estimate · </span>}
            {tripStatus(t, now) === "upcoming" && days != null && (
              <StatusPill tone={days <= 0 ? "green" : "neutral"}>
                {days < 0 ? "Now" : days === 0 ? "Today" : `in ${days} day${days === 1 ? "" : "s"}`}
              </StatusPill>
            )}
          </>
        }
        href={`/trips/${t.id}`}
      />
    );
  };
  const years = [
    ...new Set(past.map((t) => (t.ends_on ?? t.starts_on ?? "").slice(0, 4) || "Undated")),
  ];
  return (
    <div className="ui-page">
      <PageHeader
        title="Trips"
        actions={
          <AddPanel label="+ New trip">
            <Form closeOnSuccess action={saveTrip} className="ui-form">
              <label className="label">
                Name
                <input name="name" required className="input" />
              </label>
              <label className="label">
                Destination
                <input name="destination" className="input" />
              </label>
              <label className="label">
                Starts
                <input name="starts_on" type="date" className="input" />
              </label>
              <label className="label">
                Ends
                <input name="ends_on" type="date" className="input" />
              </label>
              <button className="ui-button ui-button-primary">Add trip</button>
            </Form>
          </AddPanel>
        }
      />
      <GroupedList title="Upcoming">
        {upcoming.length ? upcoming.map(row) : <Row title="No upcoming trips" />}
      </GroupedList>
      {years.map((year) => (
        <GroupedList key={year} title={year}>
          {past
            .filter((t) => ((t.ends_on ?? t.starts_on ?? "").slice(0, 4) || "Undated") === year)
            .map(row)}
        </GroupedList>
      ))}
      {cancelled.length > 0 && (
        <LazyDetails summary={`Cancelled (${cancelled.length})`}>
          <GroupedList compact>{cancelled.map(row)}</GroupedList>
        </LazyDetails>
      )}
    </div>
  );
}

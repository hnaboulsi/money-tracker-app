// Trips, their itineraries, and the flight log.
import { z } from "zod";
import { logAndApply } from "../log-apply";
import { fmt } from "../money";
import { OWNER_NAME } from "../owner";
import { must } from "../supabase";
import { loadTrip } from "../trip-load";
import { cents, day, dollars, id, note } from "./fields";
import { findRow, findTransaction, tripName } from "./lookups";
import { defineTool, READ, WRITE_NOT_IDEMPOTENT } from "./tool";
import { changedFields } from "./writes";

export const tripTools = {
  get_trip: defineTool({
    description:
      "One trip with itinerary, linked charges, refunds, IOUs, credit uses and calculated cash, points and out-of-pocket range. Shares the app's calculation; unresolved reimbursements remain uncertain. All money is integer cents. Find trip IDs with query.",
    annotations: READ,
    input: z.object({ id: id }),
    async run(db, a) {
      const trip = await loadTrip(db, a.id);
      if (!trip) throw new Error("That trip no longer exists");
      return trip;
    },
  }),
  save_trip: defineTool({
    description:
      "Adding or editing a trip (name, destination, dates, cancelled) and linking or unlinking its charges. Attach flights with save_flight trip_id. Read trips first. Omitted fields stay unchanged.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      id: id.optional().describe("trips.id to edit; omit to add"),
      name: z.string().trim().min(1).optional().describe("Required to add"),
      destination: z.string().optional(),
      starts_on: day.nullable().optional(),
      ends_on: day.nullable().optional(),
      cancelled: z.boolean().optional(),
      memo: note.optional(),
      add_transactions: z
        .array(id)
        .optional()
        .describe(
          "Charges paid for the trip (hotel, car, meals). Flights carry their own: link those with save_flight add_transactions",
        ),
      remove_transactions: z.array(id).optional(),
    }),
    async run(db, a) {
      const cur = a.id ? await findRow(db, "trips", a.id, "trip") : null;
      for (const id of a.add_transactions ?? []) await findTransaction(db, id);
      const ids = [
        ...new Set([...(cur?.transaction_ids ?? []), ...(a.add_transactions ?? [])]),
      ].filter((x) => !(a.remove_transactions ?? []).includes(x));
      const v = {
        name: a.name ?? cur?.name,
        destination: a.destination ?? cur?.destination ?? "",
        starts_on: a.starts_on !== undefined ? a.starts_on : (cur?.starts_on ?? null),
        ends_on: a.ends_on !== undefined ? a.ends_on : (cur?.ends_on ?? null),
        cancelled: a.cancelled ?? cur?.cancelled ?? false,
        memo: a.memo ?? cur?.memo ?? "",
        transaction_ids: ids,
      };
      if (!v.name) throw new Error("A new trip needs a name");
      if (v.starts_on && v.ends_on && v.ends_on < v.starts_on)
        throw new Error("The trip ends before it starts");
      return logAndApply(
        db,
        "apply_wallet_change",
        "save_trip",
        changedFields({ ...v, id: a.id }, a),
        `${cur ? "Edit" : "Add"} trip ${v.name}${v.starts_on ? ` ${v.starts_on}${v.ends_on ? ` to ${v.ends_on}` : ""}` : ""}, ${ids.length} linked charge(s)${v.cancelled ? ", cancelled" : ""}`,
        cur ?? undefined,
      );
    },
  }),
  save_trip_item: defineTool({
    description:
      "Adding or editing a manual itinerary item (hotel, car, train, activity) on a trip: dates, time, confirmation, address, cost, points, and the linked charge that paid it.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z.object({
      id: id.optional().describe("trip_items.id to edit; omit to add"),
      trip_id: id.optional().describe("Required to add"),
      kind: z.enum(["hotel", "car", "train", "activity", "other"]).optional(),
      title: z.string().trim().min(1).optional().describe("Required to add"),
      starts_on: day.optional().describe("Required to add"),
      start_time: z
        .string()
        .regex(/^\d{2}:\d{2}$/)
        .nullable()
        .optional()
        .describe("HH:MM local"),
      ends_on: day.nullable().optional(),
      confirmation: z.string().optional(),
      address: z.string().optional(),
      memo: note.optional(),
      cost: dollars
        .nonnegative()
        .nullable()
        .optional()
        .describe("Dollars as booked; only counted once transaction_id links the charge"),
      points: z.number().int().nonnegative().nullable().optional(),
      program: z.string().optional(),
      transaction_id: id
        .nullable()
        .optional()
        .describe("The charge that paid it; must be linked to the trip"),
    }),
    async run(db, a) {
      const cur = a.id ? await findRow(db, "trip_items", a.id, "itinerary item") : null;
      const { cost, ...rest } = a;
      const v = {
        trip_id: cur?.trip_id,
        kind: cur?.kind ?? "other",
        title: cur?.title,
        starts_on: cur?.starts_on,
        start_time: cur?.start_time?.slice(0, 5) ?? null,
        ends_on: cur?.ends_on ?? null,
        confirmation: cur?.confirmation ?? "",
        address: cur?.address ?? "",
        memo: cur?.memo ?? "",
        cash_cents: cur?.cash_cents ?? null,
        points: cur?.points ?? null,
        program: cur?.program ?? "",
        transaction_id: cur?.transaction_id ?? null,
        ...Object.fromEntries(
          Object.entries(rest).filter(([k, x]) => x !== undefined && k !== "id"),
        ),
        ...(cost !== undefined ? { cash_cents: cost == null ? null : cents(cost) } : {}),
      };
      if (!v.trip_id || !v.title || !v.starts_on)
        throw new Error("A new item needs trip_id, title and starts_on");
      if (cur && a.trip_id && a.trip_id !== cur.trip_id)
        throw new Error("Items can't move between trips; delete and add instead");
      if (v.ends_on && v.ends_on < v.starts_on) throw new Error("It ends before it starts");
      const trip = await tripName(db, v.trip_id);
      if (v.transaction_id) {
        const t = must(
          await db.from("trips").select("transaction_ids").eq("id", v.trip_id).single(),
        );
        if (!t.transaction_ids.includes(v.transaction_id))
          throw new Error("Link that charge to the trip first (save_trip add_transactions)");
      }
      return logAndApply(
        db,
        "apply_wallet_change",
        "save_trip_item",
        changedFields({ ...v, id: a.id }, a, { cost: "cash_cents" }),
        `${cur ? "Edit" : "Add"} ${v.kind} "${v.title}" on ${v.starts_on} in ${trip}`,
        cur ?? undefined,
      );
    },
  }),
  save_flight: defineTool({
    description:
      "Adding or editing a flight in the flight log (flown or cancelled booking: points, cash, refund, linked charges via add_transactions/remove_transactions). A flown booking dated in the future is simply booked, not a data problem.",
    annotations: WRITE_NOT_IDEMPOTENT,
    input: z
      .object({
        id: id.optional().describe("flights.id to edit; omit to add"),
        date: day.optional().describe("Required for a new flight"),
        status: z
          .enum(["flown", "cancelled"])
          .optional()
          .describe(
            "flown with a future date means booked and not yet flown; the ledger shows it as booked. That is expected, not a data problem",
          ),
        route: z.string().min(1).optional().describe("Required for a new flight, e.g. DEN-BOS"),
        airlines: z.string().optional(),
        refs: z.string().optional().describe("Confirmation codes"),
        program: z
          .string()
          .optional()
          .describe("Points program or booking source, reuse existing names (query flights)"),
        points: z.number().int().nonnegative().nullable().optional(),
        cash: dollars.nonnegative().optional().describe("Dollars paid (taxes/fees or fare)"),
        refunded: dollars.nonnegative().optional().describe("Dollars back after cancelling"),
        credits_used: z.string().optional(),
        passengers: z.string().optional(),
        memo: note.optional(),
        needs_review: z
          .boolean()
          .optional()
          .describe("Flag for review or resolve it; independent from card verification"),
        cabin: z
          .enum(["economy", "premium_economy", "business", "first"])
          .nullable()
          .optional()
          .describe("Cabin class; null clears it, omit to keep"),
        fare: dollars
          .nonnegative()
          .nullable()
          .optional()
          .describe(
            "Ticket value in dollars however it was paid (card + credits); cash is only the new money paid",
          ),
        extras: dollars
          .nonnegative()
          .optional()
          .describe("Dollars for bags and seats, kept out of airfare and cancellation loss"),
        my_cost: dollars
          .nonnegative()
          .nullable()
          .optional()
          .describe(
            "What it cost the owner, when others paid part or credit was bought for less; null clears",
          ),
        kind: z
          .enum(["flight", "hotel"])
          .optional()
          .describe("hotel = a stay booked through a travel portal; not counted as a flight"),
        rebooked_from: id
          .nullable()
          .optional()
          .describe(
            "flights.id this booking replaced. Not for credit funding: record that with save_credit_use",
          ),
        trip_id: id
          .nullable()
          .optional()
          .describe("trips.id this flight belongs to; null detaches it, omit to keep"),
        add_transactions: z
          .array(id)
          .optional()
          .describe(
            "Charges paid for this flight (fare, bags, seats); they count toward its trip through the flight. Unlink them from the trip with save_trip remove_transactions so they are not listed twice",
          ),
        remove_transactions: z.array(id).optional().describe("Charges to unlink from this flight"),
      })
      .refine((a) => !!a.id || (!!a.date && !!a.route), "A new flight needs a date and route"),
    async run(db, a) {
      const cur = a.id ? await findRow(db, "flights", a.id, "flight") : null;
      const values = {
        date: cur?.date,
        status: cur?.status ?? "flown",
        route: cur?.route,
        airlines: cur?.airlines ?? "",
        refs: cur?.refs ?? "",
        program: cur?.program ?? "",
        points: cur?.points ?? null,
        cash: (cur?.cash_cents ?? 0) / 100,
        refunded: (cur?.refunded_cents ?? 0) / 100,
        credits_used: cur?.credits_used ?? "",
        passengers: cur?.passengers ?? OWNER_NAME,
        memo: cur?.memo ?? "",
        cabin: cur?.cabin ?? null,
        kind: cur?.kind ?? "flight",
        fare: cur?.fare_cents == null ? null : cur.fare_cents / 100,
        extras: (cur?.extras_cents ?? 0) / 100,
        my_cost: cur?.my_cost_cents == null ? null : cur.my_cost_cents / 100,
        rebooked_from: cur?.rebooked_from ?? null,
        trip_id: cur?.trip_id ?? null,
        ...a,
      };
      if (values.trip_id) await tripName(db, values.trip_id);
      const { add_transactions: add = [], remove_transactions: remove = [], ...rest } = values;
      const linked =
        add.length || remove.length
          ? {
              transaction_ids: [...new Set([...(cur?.transaction_ids ?? []), ...add])].filter(
                (t) => !remove.includes(t),
              ),
            }
          : {};
      const links = [
        ...(await Promise.all(
          add.map(async (t) => {
            const x = await findTransaction(db, t);
            return `link ${x.date} ${x.memo} ${fmt(x.amount_cents)}`;
          }),
        )),
        ...(remove.length
          ? [`unlink ${remove.length} charge${remove.length === 1 ? "" : "s"}`]
          : []),
      ];
      const lost =
        values.status === "cancelled"
          ? `, lost ${fmt(cents(values.cash) - cents(values.refunded))}`
          : "";
      return logAndApply(
        db,
        "apply_record_change",
        "save_flight",
        { ...rest, ...linked },
        `${cur ? "Edit" : "Add"} flight ${values.date} ${values.route} (${values.status}${values.cabin ? `, ${values.cabin.replace("_", " ")}` : ""})${values.points ? `, ${values.points.toLocaleString("en-US")} ${values.program}` : ""}, cash ${fmt(cents(values.cash))}${lost}${a.needs_review !== undefined ? `, review ${a.needs_review ? "needed" : "resolved"}` : ""}${links.length ? `; ${links.join(", ")}` : ""}`,
        cur ?? undefined,
      );
    },
  }),
};

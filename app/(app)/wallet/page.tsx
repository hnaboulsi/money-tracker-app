import { LazyDetails, AddPanel, EditPanel, OverflowMenu } from "@/components/disclosure";
import { PageHeader, Hero, GroupedList, Row, IconTile, Ledger } from "@/components/ui";
import Link from "next/link";
import { Form } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { Categories } from "@/components/categories";
import { CategoryInput } from "@/components/category-input";
import { all, db, must } from "@/lib/supabase";
import { addDays, fmt, fmtDate, today } from "@/lib/money";
import { OWNER_NAME } from "@/lib/owner";
import { benefitLeft, creditGroups, creditState, walletOverview } from "@/lib/wallet";
import {
  addBenefitUse,
  addCreditUse,
  editBenefitUse,
  editCreditUse,
  deleteCreditUse,
  deleteTravelCredit,
  removeRecord,
  saveBenefit,
  saveTravelCredit,
} from "@/app/actions";
import { CREDIT_KINDS, FlightPicker, dollars, flightLabel } from "../points/flights-ledger";
import type { Database } from "@/lib/database.types";

type Credit = Database["public"]["Views"]["travel_credit_status"]["Row"];
type Flight = Database["public"]["Tables"]["flights"]["Row"];
type Trip = { id: string; name: string };
const TYPES = {
  travel: "Travel credit",
  gift_card: "Gift card",
  store_credit: "Store credit",
  promo: "Promo or reward",
} as const;
const PERIODS = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  semiannual: "Every 6 months",
  annual: "Yearly",
} as const;

function TripPicker({
  name,
  trips,
  value,
}: {
  name: string;
  trips: Trip[];
  value?: string | null;
}) {
  return (
    <select name={name} defaultValue={value ?? ""} className="input">
      <option value="">None</option>
      {trips.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </select>
  );
}

function CreditFields({
  c,
  flights,
  trips,
  cards,
}: {
  c?: Credit;
  flights: Flight[];
  trips: Trip[];
  cards: { id: string; name: string }[];
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="label">
        Type
        <select name="type" defaultValue={c?.type ?? "gift_card"} className="input">
          {Object.entries(TYPES).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="label">
        Issuer
        <input
          name="issuer"
          required
          defaultValue={c?.issuer ?? ""}
          placeholder="Amazon, Delta, United…"
          className="input"
        />
      </label>
      <label className="label">
        Name
        <input name="name" defaultValue={c?.name ?? ""} placeholder="Optional" className="input" />
      </label>
      <label className="label">
        Value
        <input
          name="amount"
          inputMode="decimal"
          required
          defaultValue={dollars(c?.amount_cents)}
          className="input"
        />
      </label>
      <label className="label">
        How you got it
        <select name="kind" defaultValue={c?.kind ?? "purchased"} className="input">
          {Object.entries(CREDIT_KINDS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="label">
        Paid for it
        <input
          name="cost"
          inputMode="decimal"
          defaultValue={dollars(c?.cost_cents)}
          placeholder="If bought"
          className="input"
        />
      </label>
      <label className="label">
        Issued
        <input name="issued_on" type="date" defaultValue={c?.issued_on ?? ""} className="input" />
      </label>
      <label className="label">
        Expires
        <input name="expires_on" type="date" defaultValue={c?.expires_on ?? ""} className="input" />
      </label>
      <label className="label col-span-2">
        Expiration status
        <select name="expiry_status" defaultValue={c?.expiry_status ?? "unknown"} className="input">
          <option value="unknown">Use date above, or unknown</option>
          <option value="no_expiration">Does not expire</option>
          <option value="expired">Expired (date unknown or no longer usable)</option>
        </select>
      </label>
      <label className="label">
        Account holder
        <input name="owner" defaultValue={c?.owner ?? OWNER_NAME} className="input" />
      </label>
      <label className="label">
        Reference / number
        <input name="document" defaultValue={c?.document ?? ""} className="input" />
      </label>
      <details className="col-span-2">
        <summary className="ui-disclosure-summary list-none min-h-11 cursor-pointer text-sm text-muted">
          Optional travel links
        </summary>
        <label className="label col-span-2">
          From booking
          <FlightPicker name="from_flight_id" flights={flights} value={c?.from_flight_id} />
        </label>
        <label className="label col-span-2">
          Trip
          <TripPicker name="trip_id" trips={trips} value={c?.trip_id} />
        </label>
      </details>
      <label className="label col-span-2">
        From card
        <select name="card_id" defaultValue={c?.card_id ?? ""} className="input">
          <option value="">None</option>
          {cards.map((k) => (
            <option key={k.id} value={k.id}>
              {k.name}
            </option>
          ))}
        </select>
      </label>
      <label className="label col-span-2">
        Restrictions
        <input
          name="restrictions"
          defaultValue={c?.restrictions ?? ""}
          placeholder="Name on ticket, one airline, in-store only…"
          className="input"
        />
      </label>
      <label className="label col-span-2">
        Notes
        <input name="memo" defaultValue={c?.memo ?? ""} className="input" />
      </label>
    </div>
  );
}

// One-time stored value (gift cards, store, travel and promo credit) and recurring card benefits, kept in separate sections.
// A gift card's purchase is the expense; spending it is only recorded here, so it never counts twice.
export default async function Wallet({ searchParams }: PageProps<"/wallet">) {
  const { credit: focus } = await searchParams;
  const supabase = await db();
  const [credits, uses, flights, trips, benefits, benefitUses, receipts, cards] = await Promise.all(
    [
      supabase.from("travel_credit_status").select("*").order("created_at").then(must),
      supabase
        .from("travel_credit_uses")
        .select("*")
        .order("used_on")
        .order("created_at")
        .then(must),
      supabase.from("flights").select("*").order("date", { ascending: false }).then(must),
      supabase
        .from("trips")
        .select("id, name")
        .order("starts_on", { ascending: false, nullsFirst: true })
        .then(must),
      supabase
        .from("card_credits")
        .select("*, cards(name, open_date, closed_on)")
        .order("name")
        .then(must),
      supabase.from("credit_uses").select("*").order("date", { ascending: false }).then(must),
      all((from, to) =>
        supabase
          .from("followup_receipt_links")
          .select("credit_use_id")
          .not("credit_use_id", "is", null)
          .order("credit_use_id")
          .range(from, to),
      ),
      supabase.from("cards").select("id, name").order("name").then(must),
    ],
  );
  const reconciledUses = new Set(receipts.map((r) => r.credit_use_id));
  const purchaseIds = credits.flatMap((c) => (c.transaction_id ? [c.transaction_id] : []));
  const purchases = purchaseIds.length
    ? must(
        await supabase
          .from("transactions")
          .select("id, date, memo:display_name, amount_cents")
          .in("id", purchaseIds),
      )
    : [];
  const now = today();
  const o = walletOverview(credits, uses, now);
  const byFlight = new Map(flights.map((f) => [f.id, f]));
  const byTrip = new Map(trips.map((t) => [t.id, t]));
  const open = credits
    .filter((c) => creditState(c, now) === "active")
    .toSorted((a, b) => (a.expires_on ?? "9999").localeCompare(b.expires_on ?? "9999"));
  const done = credits.filter((c) => !open.includes(c));
  const activeBenefits = benefits.filter((b) => !b.cards?.closed_on);
  const benefitState = new Map(
    activeBenefits.map((b) => [b.id, benefitLeft(b, benefitUses, b.cards?.open_date ?? null, now)]),
  );
  const groups = creditGroups(open);
  const expiry = (c: Credit) =>
    c.expiry_status === "no_expiration"
      ? "does not expire"
      : c.expires_on
        ? `expires ${fmtDate(c.expires_on)}`
        : "expiry unknown";
  const where = (u: (typeof uses)[number]) =>
    u.flight_id
      ? flightLabel(byFlight.get(u.flight_id))
      : u.trip_id
        ? (byTrip.get(u.trip_id)?.name ?? "a trip")
        : u.memo || u.expense_category?.split(":").at(-1) || "Credit used";

  const nextExpiry = open.find(
    (c) => c.expires_on && c.expiry_status !== "no_expiration",
  )?.expires_on;
  const expiringCents = nextExpiry
    ? open
        .filter((c) => c.expires_on === nextExpiry && c.expiry_status !== "no_expiration")
        .reduce((n, c) => n + c.remaining_cents, 0)
    : 0;
  const expiredCents = done
    .filter((c) => creditState(c, now) === "expired")
    .reduce((n, c) => n + c.remaining_cents, 0);
  const creditDetails = (c: Credit) => {
    const creditUses = uses.filter((u) => u.credit_id === c.id),
      purchase = purchases.find((t) => t.id === c.transaction_id);
    return (
      <EditPanel
        form={
          <AutoForm manual action={saveTravelCredit} className="mt-2 flex flex-col gap-2">
            <input type="hidden" name="id" value={c.id} />
            <CreditFields c={c} flights={flights} trips={trips} cards={cards} />
          </AutoForm>
        }
        actions={
          <>
            {c.remaining_cents > 0 && creditState(c, now) === "active" && (
              <AddPanel label="Record use">
                <Form closeOnSuccess action={addCreditUse} className="mt-3 grid grid-cols-2 gap-2">
                  <input type="hidden" name="credit_id" value={c.id} />
                  {["gift_card", "store_credit"].includes(c.type) && (
                    <label className="label col-span-2">
                      Spending category
                      <CategoryInput
                        name="expense_category"
                        placeholder="Optional: count this purchase in spending"
                      />
                    </label>
                  )}
                  <label className="label">
                    Amount used
                    <input
                      name="amount"
                      inputMode="decimal"
                      required
                      placeholder={dollars(c.remaining_cents)}
                      className="input"
                    />
                  </label>
                  <label className="label">
                    Used on
                    <input name="used_on" type="date" defaultValue={now} className="input" />
                  </label>
                  <label className="label col-span-2">
                    Note
                    <input name="memo" placeholder="What it paid for" className="input" />
                  </label>
                  <details className="col-span-2">
                    <summary className="ui-disclosure-summary list-none min-h-11 cursor-pointer text-sm text-muted">
                      Optional details
                    </summary>
                    <div className="grid grid-cols-2 gap-2">
                      {c.type === "travel" && (
                        <>
                          <label className="label">
                            Booking
                            <FlightPicker name="flight_id" flights={flights} />
                          </label>
                          <label className="label">
                            Trip
                            <TripPicker name="trip_id" trips={trips} />
                          </label>
                        </>
                      )}
                      <label className="label col-span-2">
                        Extra spent because of the credit (estimate)
                        <input
                          name="avoidable_premium"
                          inputMode="decimal"
                          placeholder="What you would not have spent otherwise"
                          className="input"
                        />
                      </label>
                    </div>
                  </details>
                  <button className="btn btn-primary col-span-2">Record use</button>
                </Form>
              </AddPanel>
            )}
            <OverflowMenu>
              <Form action={deleteTravelCredit}>
                <input type="hidden" name="id" value={c.id} />
                <button className="ui-destructive">Delete credit (restorable from Archive)</button>
              </Form>
            </OverflowMenu>
          </>
        }
      >
        <Ledger
          items={[
            { label: "Issued", cents: c.amount_cents },
            ...creditUses.map((u) => ({ label: u.memo || where(u), cents: -u.amount_cents })),
          ]}
          total={{ label: "Left", cents: c.remaining_cents }}
        />
        {c.document && <p className="ui-caption">Reference: {c.document}</p>}
        {c.restrictions && <p className="ui-secondary">{c.restrictions}</p>}
        {c.memo && <p className="ui-secondary">{c.memo}</p>}
        {purchase && (
          <Link href={`/t/${purchase.id}`} className="ui-text-link">
            Purchase · {purchase.memo}
          </Link>
        )}
        {c.from_flight_id && (
          <p className="ui-caption">From {flightLabel(byFlight.get(c.from_flight_id))}</p>
        )}
        {creditUses.length > 0 && (
          <LazyDetails summary={`Use history (${creditUses.length})`}>
            <GroupedList compact>
              {creditUses.map((u) => (
                <LazyDetails
                  key={u.id}
                  summary={
                    <Row
                      title={u.memo || where(u)}
                      subtitle={u.used_on ? fmtDate(u.used_on) : "Date not set"}
                      value={fmt(u.amount_cents)}
                      trailing
                    />
                  }
                >
                  <EditPanel
                    form={
                      <AutoForm manual action={editCreditUse} className="grid grid-cols-2 gap-2">
                        <input type="hidden" name="id" value={u.id} />
                        {["gift_card", "store_credit"].includes(c.type) && (
                          <label className="label col-span-2">
                            Spending category
                            <CategoryInput
                              name="expense_category"
                              defaultValue={u.expense_category ?? ""}
                              placeholder="Leave blank if already counted when you got it"
                            />
                          </label>
                        )}
                        <label className="label">
                          Amount
                          <input
                            name="amount"
                            inputMode="decimal"
                            required
                            defaultValue={dollars(u.amount_cents)}
                            className="input"
                          />
                        </label>
                        <label className="label">
                          Used on
                          <input
                            name="used_on"
                            type="date"
                            defaultValue={u.used_on ?? ""}
                            className="input"
                          />
                        </label>
                        <label className="label col-span-2">
                          Note
                          <input name="memo" defaultValue={u.memo} className="input" />
                        </label>
                        <details className="col-span-2">
                          <summary className="ui-disclosure-summary list-none min-h-11 cursor-pointer text-sm text-muted">
                            Optional details
                          </summary>
                          <div className="grid grid-cols-2 gap-2">
                            {(c.type === "travel" || u.flight_id || u.trip_id) && (
                              <>
                                <label className="label">
                                  Booking
                                  <FlightPicker
                                    name="flight_id"
                                    flights={flights}
                                    value={u.flight_id}
                                  />
                                </label>
                                <label className="label">
                                  Trip
                                  <TripPicker name="trip_id" trips={trips} value={u.trip_id} />
                                </label>
                              </>
                            )}
                            <label className="label col-span-2">
                              Extra spent because of the credit (estimate)
                              <input
                                name="avoidable_premium"
                                inputMode="decimal"
                                defaultValue={dollars(u.avoidable_premium_cents)}
                                placeholder="What you would not have spent otherwise"
                                className="input"
                              />
                            </label>
                          </div>
                        </details>
                      </AutoForm>
                    }
                    actions={
                      <OverflowMenu>
                        <Form action={deleteCreditUse}>
                          <input type="hidden" name="id" value={u.id} />
                          <button
                            className="ui-destructive"
                            aria-label={`Remove this ${fmt(u.amount_cents)} use`}
                          >
                            Remove use
                          </button>
                        </Form>
                      </OverflowMenu>
                    }
                  >
                    {u.memo && <p className="ui-secondary">{u.memo}</p>}
                  </EditPanel>
                </LazyDetails>
              ))}
            </GroupedList>
          </LazyDetails>
        )}
      </EditPanel>
    );
  };
  const creditRow = (c: Credit, history = false) => {
    const state = creditState(c, now),
      from = c.from_flight_id ? byFlight.get(c.from_flight_id) : null;
    return (
      <LazyDetails
        key={c.id}
        id={`credit-${c.id}`}
        defaultOpen={focus === c.id}
        summary={
          <Row
            tile={
              <IconTile
                name={c.issuer}
                kind={c.type === "travel" ? "flight" : c.type === "gift_card" ? "gift" : "wallet"}
              />
            }
            title={c.issuer}
            subtitle={`${TYPES[c.type as keyof typeof TYPES] ?? c.type} · ${expiry(c)}${history && from ? ` · ${from.route}` : history && c.memo ? ` · ${c.memo}` : ""}`}
            value={fmt(c.remaining_cents)}
            caption={
              state === "expired" ? (
                <span className="ui-negative">lost</span>
              ) : state === "used" ? (
                "used up"
              ) : undefined
            }
            trailing
          />
        }
      >
        {creditDetails(c)}
      </LazyDetails>
    );
  };
  const years = [
    ...new Set(done.map((c) => (c.expires_on ?? c.issued_on ?? c.created_at).slice(0, 4))),
  ]
    .sort()
    .reverse();
  return (
    <div className="ui-page">
      <Categories />
      <PageHeader
        title="Wallet"
        actions={
          <AddPanel label="+ Add credit">
            <Form closeOnSuccess action={saveTravelCredit}>
              <CreditFields flights={flights} trips={trips} cards={cards} />
              <button className="ui-button ui-button-primary">Add</button>
            </Form>
          </AddPanel>
        }
      />
      <Hero label="Usable credit" cents={o.available_cents} />
      {expiringCents > 0 && nextExpiry && nextExpiry <= addDays(now, 30) && (
        <p className="ui-secondary">
          Next expiry: {fmt(expiringCents)} · {fmtDate(nextExpiry)}
        </p>
      )}
      {(
        [
          ["Travel", groups.filter((g) => g.type === "travel")],
          ["Gift cards & store credit", groups.filter((g) => g.type !== "travel")],
        ] as const
      )
        .filter(([, gs]) => gs.length)
        .map(([name, gs]) => (
          <GroupedList
            key={name}
            title={name}
            total={fmt(gs.reduce((n, g) => n + g.remaining_cents, 0))}
          >
            {gs.map((g) =>
              g.credits.length === 1 ? (
                creditRow(g.credits[0])
              ) : (
                <LazyDetails
                  key={g.key}
                  defaultOpen={g.credits.some((c) => c.id === focus)}
                  summary={
                    <Row
                      tile={
                        <IconTile
                          name={g.issuer}
                          kind={
                            g.type === "travel"
                              ? "flight"
                              : g.type === "gift_card"
                                ? "gift"
                                : "wallet"
                          }
                        />
                      }
                      title={g.issuer}
                      subtitle={`${g.credits.length} credits · ${g.expires_on ? `earliest expires ${fmtDate(g.expires_on)}` : "expiry unknown"}`}
                      value={fmt(g.remaining_cents)}
                      trailing
                    />
                  }
                >
                  <GroupedList>{g.credits.map((c) => creditRow(c))}</GroupedList>
                </LazyDetails>
              ),
            )}
          </GroupedList>
        ))}
      {!groups.length && <p className="ui-caption">No usable credit.</p>}
      <LazyDetails
        defaultOpen={done.some((c) => c.id === focus)}
        summary={
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
            <span>Used credits and history</span>
            {expiredCents > 0 && (
              <span className="ui-caption ui-negative">{fmt(expiredCents)} lost to expiry</span>
            )}
          </span>
        }
      >
        {years.map((year) => (
          <GroupedList key={year} title={year} compact>
            {done
              .filter((c) => (c.expires_on ?? c.issued_on ?? c.created_at).startsWith(year))
              .map((c) => creditRow(c, true))}
          </GroupedList>
        ))}
      </LazyDetails>
      <GroupedList title="Card benefits" action={<AddBenefit />}>
        {activeBenefits.length ? (
          activeBenefits.map((b) => {
            const s = benefitState.get(b.id)!;
            return (
              <LazyDetails
                key={b.id}
                summary={
                  <Row
                    tile={<IconTile name={b.name} kind="gift" />}
                    title={b.name}
                    subtitle={`${b.cards?.name} · resets ${fmtDate(s.next)}`}
                    value={fmt(s.left_cents)}
                    caption={`of ${fmt(b.amount_cents)} left`}
                    trailing
                  />
                }
              >
                <EditPanel
                  form={
                    <AutoForm manual action={saveBenefit} className="mt-2">
                      <input type="hidden" name="id" value={b.id} />
                      <BenefitFields b={b} />
                    </AutoForm>
                  }
                  actions={
                    <>
                      <AddPanel label="Record use">
                        <Form
                          closeOnSuccess
                          action={addBenefitUse}
                          className="mt-2 flex flex-wrap gap-2"
                        >
                          <input type="hidden" name="credit_id" value={b.id} />
                          <input
                            name="amount"
                            inputMode="decimal"
                            required
                            placeholder={dollars(s.left_cents)}
                            aria-label="Amount used"
                            className="input w-28"
                          />
                          <input
                            name="date"
                            type="date"
                            defaultValue={now}
                            aria-label="Date used"
                            className="input w-40"
                          />
                          <button className="btn btn-primary">Record use</button>
                        </Form>
                      </AddPanel>
                      <OverflowMenu>
                        <Form action={removeRecord}>
                          <input type="hidden" name="table" value="card_credits" />
                          <input type="hidden" name="id" value={b.id} />
                          <button className="ui-destructive">Delete benefit and its uses</button>
                        </Form>
                      </OverflowMenu>
                    </>
                  }
                >
                  {b.memo && <p className="ui-secondary">{b.memo}</p>}
                  <GroupedList compact>
                    {benefitUses
                      .filter((u) => u.credit_id === b.id)
                      .map((u) => (
                        <LazyDetails
                          key={u.id}
                          summary={
                            <Row
                              title={fmtDate(u.date)}
                              value={fmt(u.amount_cents)}
                              caption={u.date < s.start ? "Earlier period" : undefined}
                              trailing
                            />
                          }
                        >
                          {reconciledUses.has(u.id) ? (
                            <p className="ui-caption">
                              This use is linked to money you received. Unlink it under Expected
                              refunds & reimbursements before changing it.
                            </p>
                          ) : (
                            <EditPanel
                              form={
                                <AutoForm
                                  manual
                                  action={editBenefitUse}
                                  className="flex flex-wrap gap-2"
                                >
                                  <input type="hidden" name="id" value={u.id} />

                                  <label className="label">
                                    Amount
                                    <input
                                      name="amount"
                                      inputMode="decimal"
                                      required
                                      defaultValue={dollars(u.amount_cents)}
                                      className="input w-28"
                                    />
                                  </label>
                                  <label className="label">
                                    Used on
                                    <input
                                      name="date"
                                      type="date"
                                      required
                                      defaultValue={u.date}
                                      className="input w-40"
                                    />
                                  </label>
                                </AutoForm>
                              }
                              actions={
                                <OverflowMenu>
                                  <Form action={removeRecord}>
                                    <input type="hidden" name="table" value="credit_uses" />
                                    <input type="hidden" name="id" value={u.id} />
                                    <button
                                      className="ui-destructive"
                                      aria-label={`Remove this ${fmt(u.amount_cents)} use`}
                                    >
                                      Remove use
                                    </button>
                                  </Form>
                                </OverflowMenu>
                              }
                            >
                              {u.transaction_id && (
                                <Link href={`/t/${u.transaction_id}`} className="ui-text-link">
                                  Open transaction
                                </Link>
                              )}
                            </EditPanel>
                          )}
                        </LazyDetails>
                      ))}
                  </GroupedList>
                </EditPanel>
              </LazyDetails>
            );
          })
        ) : (
          <Row title={<span className="ui-caption">No card benefits tracked</span>} />
        )}
      </GroupedList>
    </div>
  );
}

type Benefit = {
  card_id: string;
  name: string;
  amount_cents: number;
  period: string;
  resets: string;
  memo: string;
};

function BenefitFields({ b, cards }: { b?: Benefit; cards?: { id: string; name: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {cards ? (
        <label className="label col-span-2">
          Card
          <select name="card_id" required className="input">
            {cards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <input type="hidden" name="card_id" value={b?.card_id} />
      )}
      <label className="label">
        Benefit
        <input
          name="name"
          required
          defaultValue={b?.name}
          placeholder="Uber Cash, airline fee…"
          className="input"
        />
      </label>
      <label className="label">
        Amount per period
        <input
          name="amount"
          inputMode="decimal"
          required
          defaultValue={dollars(b?.amount_cents)}
          className="input"
        />
      </label>
      <label className="label">
        Period
        <select name="period" defaultValue={b?.period ?? "annual"} className="input">
          {Object.entries(PERIODS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="label">
        Resets
        <select name="resets" defaultValue={b?.resets ?? "calendar"} className="input">
          <option value="calendar">Calendar</option>
          <option value="anniversary">Card anniversary</option>
        </select>
      </label>
      <label className="label col-span-2">
        Notes
        <input name="memo" defaultValue={b?.memo} className="input" />
      </label>
    </div>
  );
}

async function AddBenefit() {
  const cards = must(
    await (await db()).from("cards").select("id,name").is("closed_on", null).order("name"),
  );
  return (
    <AddPanel label="+ Add benefit">
      <Form closeOnSuccess action={saveBenefit}>
        <BenefitFields cards={cards} />
        <button className="ui-button ui-button-primary" disabled={!cards.length}>
          Add
        </button>
      </Form>
    </AddPanel>
  );
}

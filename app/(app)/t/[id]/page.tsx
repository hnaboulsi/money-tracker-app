import { Hero, HeroValue, PageHeader } from "@/components/ui";
import Link from "next/link";
import { rankPurchases } from "@/lib/link-suggest";
import { notFound } from "next/navigation";
import { db, likeEscape, maybe, must } from "@/lib/supabase";
import { addDays, fmt, fmtDate, today } from "@/lib/money";
import { Badges } from "@/lib/badges";
import { purchaseWindow } from "@/lib/match";
import { Categories } from "@/components/categories";
import { Followups } from "@/components/followups";
import { trackExpected } from "@/app/actions";
import { Form } from "@/components/form";
import { TransactionEditor } from "@/components/transaction-editor";
import { prorateAllocations } from "@/lib/category-splits";
import { loadCategorySplits } from "@/lib/category-split-store";
import { BreakdownCard } from "@/components/breakdown";
import { allocate, loadBreakdown, matchingShares, openFor, suggestPerson } from "@/lib/reimburse";
import {
  addIou,
  deleteIou,
  deleteTxn,
  linkCreditPurchase,
  linkPurchase,
  recordRepayment,
  setTripTransaction,
  undoMatch,
  unlinkPurchase,
} from "@/app/actions";
import { z } from "zod";

const KIND: Record<string, string> = {
  reimbursement: "Reimbursement",
  refund: "Refund",
  credit: "Card credit",
};

export default async function Txn({ params, searchParams }: PageProps<"/t/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const sp = await searchParams;
  const find = String(sp.find ?? "").trim();
  const supabase = await db();
  const t = maybe(
    await supabase
      .from("transactions")
      .select(
        "*, ious!ious_transaction_id_fkey(id, amount_cents, memo, payment_id, pledge, cash, is_settlement, person_id, people(name))",
      )
      .eq("id", id)
      .maybeSingle(),
  );
  if (!t) notFound();
  // purchases this money could pay back: any account, at least this amount, from a few months before it arrived to a month after
  let candidates = supabase
    .from("transactions")
    .select("id, date, memo:display_name, description, account_id, amount_cents, accounts(name)")
    .lt("amount_cents", 0)
    .lte("amount_cents", -t.amount_cents)
    .eq("stale", false)
    .is("refund_of", null)
    .gte("date", purchaseWindow(t.date, !!find).from)
    .lte("date", purchaseWindow(t.date, !!find).to)
    .order("date", { ascending: false })
    .limit(200);
  // Transfers (own accounts, card payments) stay out of the suggestions, but a search can find one, e.g. a Zelle the bank labeled a transfer.
  candidates = find
    ? candidates.ilike("search", `%${likeEscape(find)}%`)
    : candidates.neq("spending_type", "transfer");
  const [accounts, linkedTo, purchases, people, repays, owing, categorySplits, paysBack] =
    await Promise.all([
      supabase.from("accounts").select("id, name, hidden").order("name").then(must),
      t.refund_of
        ? supabase
            .from("transactions")
            .select("id, date, memo:display_name, amount_cents, accounts(name)")
            .eq("id", t.refund_of)
            .maybeSingle()
            .then(maybe)
        : null,
      t.amount_cents > 0 && !t.refund_of ? candidates.then(must) : [],
      supabase.from("people").select("name").order("name").then(must),
      t.amount_cents > 0
        ? supabase
            .from("ious")
            .select(
              "id, amount_cents, transaction_id, people(name), transactions:transaction_id(memo)",
            )
            .eq("payment_id", id)
            .then(must)
        : [],
      t.amount_cents > 0
        ? supabase
            .from("iou_status")
            .select("person, owed_cents, repaid_cents")
            .neq("status", "paid")
            .then(must)
        : [],
      loadCategorySplits(supabase, [id, ...(t.refund_of ? [t.refund_of] : [])]),
      t.amount_cents > 0
        ? supabase
            .from("reimbursement_links")
            .select(
              "purchase_id, amount_cents, transactions!reimbursement_links_purchase_id_fkey!inner(date, memo:display_name, accounts(name))",
            )
            .eq("deposit_id", id)
            .order("purchase_id")
            .then(must)
        : [],
    ]);
  const ranked = rankPurchases(t, purchases).slice(0, 8),
    suggestions = ranked.map((r) => r.p);
  // owed rows only; repayments and pledges show in the breakdown and on the person's page
  const ious = t.ious.filter((i) => !i.payment_id && !i.pledge && !i.cash && !i.is_settlement);
  const covered = ious.filter(
    (i) =>
      i.amount_cents < 0 &&
      !ious.some((other) => other.person_id === i.person_id && other.amount_cents > 0),
  );
  const b = t.amount_cents < 0 ? await loadBreakdown(supabase, [id]) : null;
  const status = new Map(b?.people.map((o) => [o.person, o]));
  // incoming money: who probably sent it, and that person's open purchases split oldest first
  const openTotals = [
    ...owing.reduce(
      (m, o) =>
        m.set(
          o.person ?? "",
          (m.get(o.person ?? "") ?? 0) + (o.owed_cents ?? 0) - (o.repaid_cents ?? 0),
        ),
      new Map<string, number>(),
    ),
  ].map(([person, open_cents]) => ({ person, open_cents }));
  const payer =
    t.amount_cents > 0 && !t.refund_of
      ? String(sp.person ?? "").trim() || suggestPerson(t, openTotals) || ""
      : "";
  const used = repays.reduce((s, r) => s - r.amount_cents, 0);
  const { purchases: open, ambiguous } = payer
    ? await openFor(supabase, payer)
    : { purchases: [], ambiguous: false };
  const offsets = new Map(
    await Promise.all(
      (b?.people ?? [])
        .filter((o) => o.open_cents)
        .map(async (o) => {
          const history = await matchingShares(supabase, o.person);
          return [
            o.person,
            history.open.some((s) => s.purchase_id === id)
              ? history.ambiguous
                ? "Check balance"
                : ""
              : "Offset in balance",
          ] as const;
        }),
    ),
  );
  const balances = new Map(
    covered.length
      ? must(
          await supabase
            .from("person_balances")
            .select("id, balance_cents")
            .in(
              "id",
              covered.map((i) => i.person_id),
            ),
        ).map((p) => [p.id, p.balance_cents])
      : [],
  );
  const split = new Map(
    allocate(ambiguous ? 0 : t.amount_cents - used, open).map((x) => [
      x.purchase_id,
      x.amount_cents,
    ]),
  );

  const canSplit =
    !t.pending &&
    !t.stale &&
    t.amount_cents !== 0 &&
    !["income", "transfer"].includes(t.spending_type) &&
    !repays.length &&
    ![
      "transfer",
      "transfers",
      "credit card payment",
      "credit card payments",
      "payment",
      "payments",
    ].includes((t.category ?? "").trim().toLowerCase()) &&
    !/^\[.*\]$/.test(t.category ?? "");
  const account = accounts.find((a) => a.id === t.account_id)?.name;
  const summary =
    "ui-disclosure-summary list-none flex min-h-12 cursor-pointer items-center justify-between font-medium";

  return (
    <div className="ui-page ui-page-tight">
      <PageHeader title={t.display_name ?? t.memo} />
      <Hero
        label={[
          fmtDate(t.date),
          account,
          categorySplits[id]?.length ? "Multiple categories" : t.category,
        ]
          .filter(Boolean)
          .join(" · ")}
        subline={
          t.description && t.description !== (t.display_name ?? t.memo)
            ? `Statement shows: ${t.description}`
            : undefined
        }
      >
        <span
          className={
            t.amount_cents > 0 && t.spending_type !== "transfer" ? "text-positive" : undefined
          }
        >
          <HeroValue cents={t.amount_cents} />
        </span>
        <div className="flex flex-wrap gap-1 empty:hidden">
          <Badges t={{ ...t, ious: [{ count: b?.people.length ? 0 : ious.length }] }} />
        </div>
      </Hero>
      {t.manual_date && (
        <Form action={undoMatch} className="text-sm text-muted">
          <input type="hidden" name="id" value={id} />
          Matched to the bank&apos;s copy (you entered {fmtDate(t.manual_date)}).{" "}
          <button className="text-accent underline">Undo match</button>
        </Form>
      )}

      <Categories />

      {paysBack.length > 0 && (
        <section className="card flex flex-col gap-1">
          <h2 className="font-medium">Pays back</h2>
          <ul className="divide-y divide-line">
            {paysBack.map((l) => {
              const p = l.transactions;
              return (
                <li key={l.purchase_id}>
                  <Link
                    href={`/t/${l.purchase_id}`}
                    className="flex min-h-12 items-center gap-3 py-1"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{p.memo}</span>
                      <span className="text-xs text-muted">
                        {[fmtDate(p.date), p.accounts?.name].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="tabular-nums">{fmt(l.amount_cents)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted">
            {fmt(t.amount_cents - paysBack.reduce((s, l) => s + l.amount_cents, 0))} of this deposit
            counts as income.
          </p>
        </section>
      )}

      {t.amount_cents > 0 && !t.refund_of && !paysBack.length && (
        <details className="card py-0" open={!!payer || repays.length > 0}>
          <summary className={summary}>Match a personal repayment</summary>
          <div className="flex flex-col gap-3 pb-4">
            {repays.length > 0 && (
              <ul className="divide-y divide-line text-sm">
                {repays.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 py-1">
                    <Link href={`/t/${r.transaction_id}`} className="min-w-0 flex-1 truncate">
                      {r.people.name} paid back {r.transactions?.memo}
                    </Link>
                    <span className="tabular-nums">{fmt(-r.amount_cents)}</span>
                    <Form action={deleteIou}>
                      <input type="hidden" name="id" value={r.id} />
                      <button aria-label="Remove this repayment" className="btn">
                        ×
                      </button>
                    </Form>
                  </li>
                ))}
              </ul>
            )}
            {used < t.amount_cents && (
              <>
                <form className="flex gap-2">
                  <input
                    name="person"
                    list="owing"
                    defaultValue={payer}
                    placeholder="Who sent it?"
                    aria-label="Who sent it"
                    className="input"
                  />
                  <datalist id="owing">
                    {openTotals.map((o) => (
                      <option key={o.person} value={o.person}>
                        {fmt(o.open_cents)} open
                      </option>
                    ))}
                  </datalist>
                  <button className="btn">Show</button>
                </form>
                {payer &&
                  (open.length ? (
                    <Form action={recordRepayment} className="flex flex-col gap-2">
                      <input type="hidden" name="id" value={id} />
                      {ambiguous && (
                        <p>
                          Other entries offset these purchases. Check the net balance before
                          matching.
                        </p>
                      )}
                      <input type="hidden" name="person" value={payer} />
                      <ul className="divide-y divide-line text-sm">
                        {open.map((o) => (
                          <li key={o.purchase_id} className="flex min-h-12 items-center gap-3">
                            <span className="min-w-0 flex-1">
                              <Link href={`/t/${o.purchase_id}`} className="block truncate">
                                {o.memo}
                              </Link>
                              <span className="text-xs text-muted">
                                {fmtDate(o.date)} · {fmt(o.open_cents)} open
                              </span>
                            </span>
                            <input
                              name={`pay:${o.purchase_id}`}
                              defaultValue={
                                split.has(o.purchase_id)
                                  ? (split.get(o.purchase_id)! / 100).toFixed(2)
                                  : ""
                              }
                              inputMode="decimal"
                              placeholder="0.00"
                              aria-label={`Amount toward ${o.memo}`}
                              className="input w-24"
                            />
                          </li>
                        ))}
                      </ul>
                      <button className="btn btn-primary">Save repayment</button>
                    </Form>
                  ) : (
                    <p className="text-sm text-muted">{payer} has no open purchases.</p>
                  ))}
              </>
            )}
          </div>
        </details>
      )}

      {t.amount_cents > 0 && !repays.length && !paysBack.length && (
        <details className="card py-0" open={!!find || !!linkedTo}>
          <summary className={summary}>
            {linkedTo ? "Linked purchase" : "Match a refund, credit or reimbursement"}
          </summary>
          <div className="flex flex-col gap-3 pb-4">
            {linkedTo ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="min-w-0 flex-1 text-sm">
                  {KIND[t.refund_kind ?? "refund"]} for{" "}
                  <Link href={`/t/${linkedTo.id}`} className="text-accent">
                    {linkedTo.memo}
                  </Link>
                  <span className="block text-xs text-muted">
                    {fmtDate(linkedTo.date)} · {linkedTo.accounts?.name} ·{" "}
                    {fmt(linkedTo.amount_cents)}
                  </span>
                </p>
                <Form action={unlinkPurchase}>
                  <input type="hidden" name="id" value={id} />
                  <button className="btn">Unlink</button>
                </Form>
              </div>
            ) : (
              <>
                <form className="flex gap-2" role="search">
                  <input
                    name="find"
                    type="search"
                    defaultValue={find}
                    placeholder="Search purchases, e.g. Apple"
                    aria-label="Search purchases"
                    className="input"
                  />
                  <button className="btn">Find</button>
                </form>
                {suggestions.length ? (
                  <Form action={linkPurchase} className="flex flex-col gap-2">
                    <input type="hidden" name="id" value={id} />
                    <fieldset className="flex flex-wrap gap-x-4 text-sm">
                      <legend className="sr-only">What kind of money back</legend>
                      {Object.entries(KIND).map(([v, label]) => (
                        <label key={v} className="flex min-h-11 items-center gap-2">
                          <input
                            type="radio"
                            name="kind"
                            value={v}
                            defaultChecked={v === "refund"}
                          />{" "}
                          {v === "reimbursement" ? "Employer or other reimbursement" : label}
                        </label>
                      ))}
                    </fieldset>
                    <ul className="divide-y divide-line">
                      {suggestions.map((p, i) => (
                        <li key={p.id}>
                          <label className="flex min-h-12 cursor-pointer items-center gap-3 py-1">
                            <input
                              type="radio"
                              name="purchase"
                              value={p.id}
                              required
                              defaultChecked={i === 0 && ranked[0].shared > 0}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate">{p.memo}</span>
                              <span className="text-xs text-muted">
                                {fmtDate(p.date)} · {p.accounts?.name}
                              </span>
                            </span>
                            <span className="tabular-nums">{fmt(p.amount_cents)}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                    <button className="btn btn-primary">Link</button>
                  </Form>
                ) : (
                  <p className="text-sm text-muted">
                    No purchase of at least {fmt(t.amount_cents)} found
                    {find && ` matching “${find}”`}.
                  </p>
                )}
              </>
            )}
          </div>
        </details>
      )}

      {b && (b.credits || b.expected || b.reimbursed || b.people.length || covered.length) ? (
        <section className="border-y border-line py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-medium">
              {covered.length
                ? "Your share"
                : b.projected === b.actual
                  ? "Your cost"
                  : b.expected || b.possible_overlap
                    ? "Projected cost"
                    : "Your share if repaid"}
            </h2>
            <strong className="text-xl">
              {b.projected === null
                ? `${fmt(b.projected_min)} – ${fmt(b.projected_max)}`
                : fmt(b.projected)}
            </strong>
          </div>
          {covered.map((i) => (
            <Link
              key={i.id}
              href={`/people/${i.person_id}`}
              className="flex min-h-11 items-center justify-between gap-2 text-sm"
            >
              <span>
                {i.people.name} covered {fmt(-i.amount_cents)}
                {(balances.get(i.person_id) ?? 0) <= i.amount_cents &&
                  " · You owe " + fmt(-i.amount_cents) + " for this purchase"}
              </span>
              <span className="shrink-0 text-accent">View balance</span>
            </Link>
          ))}
          {!covered.length && b.projected !== b.actual && (
            <p className="text-sm text-muted">Cost so far {fmt(b.actual)}</p>
          )}
          {b.possible_overlap > 0 && (
            <p className="text-sm text-muted">
              Review the linked reimbursement before recording another payment.
            </p>
          )}
          {b.people
            .filter((o) => o.open_cents > 0)
            .map((o) => (
              <div
                className="flex flex-wrap items-center justify-between gap-x-3 text-sm"
                key={o.person}
              >
                {offsets.get(o.person) ? (
                  <Link className="py-3 text-accent" href={`/people/${o.person_id}`}>
                    {o.person} · {offsets.get(o.person)}
                  </Link>
                ) : (
                  <>
                    <span className="min-w-0 wrap-anywhere">
                      {o.person} owes you {fmt(o.open_cents)}
                      {o.status === "partial" && " · Partly paid"}
                    </span>
                    {o.person_id && (
                      <Link
                        className="flex min-h-11 items-center text-accent"
                        href={`/people/${o.person_id}?purchase=${id}`}
                        aria-label={`Match repayment from ${o.person}`}
                      >
                        Match repayment
                      </Link>
                    )}
                  </>
                )}
              </div>
            ))}
          {b.expected > 0 && <p className="text-sm">Expected credits {fmt(b.expected)}</p>}
          <details open={b.possible_overlap > 0}>
            <summary className={summary + " text-sm text-muted"}>Cost breakdown</summary>
            <BreakdownCard b={b} />
          </details>
        </section>
      ) : null}
      {t.note && <p className="whitespace-pre-wrap wrap-anywhere text-sm text-muted">{t.note}</p>}

      <div className="card divide-y divide-line py-0">
        <details>
          <summary className={summary}>Edit transaction</summary>
          <div className="pb-4">
            <TransactionEditor
              key={id}
              t={t}
              accounts={accounts}
              allocations={categorySplits[id] ?? []}
              canSplit={canSplit}
            />
            {t.refund_of &&
              !categorySplits[id]?.length &&
              !!categorySplits[t.refund_of]?.length && (
                <div className="card text-sm">
                  <p className="mb-2 text-xs text-muted">
                    This money back follows the{" "}
                    <Link href={`/t/${t.refund_of}`} className="text-accent">
                      purchase’s category split
                    </Link>
                    . Use Split categories to allocate it differently.
                  </p>
                  {prorateAllocations(categorySplits[t.refund_of], t.amount_cents).map((a, i) => (
                    <p key={i} className="flex justify-between gap-3 py-1">
                      <span>{a.category}</span>
                      <span className="tabular-nums">{fmt(a.amount_cents)}</span>
                    </p>
                  ))}
                </div>
              )}
          </div>
        </details>
        <details>
          <summary className={summary}>
            {ious.length ? "Manage shares" : "Split with someone"}
            <span className="text-sm text-muted">{ious.length || ""}</span>
          </summary>
          <ul className="divide-y divide-line">
            {ious.map((i) => (
              <li key={i.id} className="flex items-center gap-2 py-1">
                <span className="flex-1">
                  {i.people.name} {i.amount_cents > 0 ? "owes you" : "you owe"}{" "}
                  {fmt(Math.abs(i.amount_cents))}
                  {!offsets.get(i.people.name) && status.get(i.people.name) && (
                    <span className="ml-2 text-xs text-muted">
                      {
                        (
                          { unpaid: "Unpaid", partial: "Partly paid", paid: "Paid" } as Record<
                            string,
                            string
                          >
                        )[status.get(i.people.name)!.status]
                      }
                    </span>
                  )}
                </span>
                <Form action={deleteIou}>
                  <input type="hidden" name="id" value={i.id} />
                  <button aria-label={`Remove IOU for ${i.people.name}`} className="btn">
                    ×
                  </button>
                </Form>
              </li>
            ))}
          </ul>
          <Form action={addIou} className="flex flex-wrap gap-2 pb-3 pt-1">
            <input type="hidden" name="transaction_id" value={id} />
            <input type="hidden" name="memo" value={t.memo} />
            <input type="hidden" name="date" value={t.date} />
            <input
              name="person"
              list="people"
              required
              placeholder="Person"
              aria-label="Person"
              className="input min-w-40 flex-1"
            />
            <datalist id="people">
              {people.map((p) => (
                <option key={p.name} value={p.name} />
              ))}
            </datalist>
            <input
              name="amount"
              inputMode="decimal"
              defaultValue={(Math.abs(t.amount_cents) / 200).toFixed(2)}
              aria-label="IOU amount"
              className="input w-28"
            />
            <label className="ui-check">
              <input type="checkbox" name="owes_me" defaultChecked /> Owes me
            </label>
            <button className="btn">Add</button>
          </Form>
        </details>

        <TripAndWallet id={id} summary={summary} />

        {t.amount_cents < 0 && !t.pending && !t.stale && (
          <details>
            <summary className={summary}>Track a refund, credit or reimbursement</summary>
            <div className="pb-3">
              <Followups purchaseId={id} />
            </div>
            <Form action={trackExpected} className="grid grid-cols-1 gap-2 pb-3 sm:grid-cols-2">
              <input type="hidden" name="purchase_id" value={id} />
              <label className="label sm:col-span-2">
                Type
                <select name="refund_kind" className="input">
                  <option value="refund">Merchant refund</option>
                  <option value="reimbursement">Employer or other reimbursement</option>
                </select>
              </label>
              <label className="label">
                Expected amount
                <input name="amount" inputMode="decimal" required className="input" />
              </label>
              <label className="label">
                Expected by
                <input
                  name="due_on"
                  type="date"
                  required
                  defaultValue={addDays(today(), 14)}
                  className="input"
                />
              </label>
              <label className="label sm:col-span-2">
                Note
                <input name="memo" className="input" />
              </label>
              <button className="btn sm:col-span-2">Track it</button>
            </Form>
          </details>
        )}

        <details>
          <summary className={`${summary} text-muted`}>Delete</summary>
          <Form action={deleteTxn} className="pb-3">
            <input type="hidden" name="id" value={id} />
            <button className="btn-danger">Delete (you can restore it from Archive)</button>
          </Form>
        </details>
      </div>
    </div>
  );
}

// Which trip this charge belongs to, and which wallet credit it bought (a gift card purchase is the only expense for it).
async function TripAndWallet({ id, summary }: { id: string; summary: string }) {
  const supabase = await db();
  const [trips, credits] = await Promise.all([
    supabase
      .from("trips")
      .select("id, name, transaction_ids")
      .order("starts_on", { ascending: false, nullsFirst: true })
      .then(must),
    supabase
      .from("travel_credits")
      .select("id, issuer, name, amount_cents, transaction_id")
      .order("created_at", { ascending: false })
      .then(must),
  ]);
  const inTrips = trips.filter((x) => x.transaction_ids.includes(id)),
    bought = credits.filter((c) => c.transaction_id === id);
  return (
    <details>
      <summary className={summary}>
        Trip & wallet
        <span className="text-sm text-muted">{inTrips.length + bought.length || ""}</span>
      </summary>
      <ul className="divide-y divide-line">
        {inTrips.map((x) => (
          <li key={x.id} className="flex items-center gap-2 py-1">
            <Link href={`/trips/${x.id}`} className="flex-1">
              Trip: {x.name}
            </Link>
            <Form action={setTripTransaction}>
              <input type="hidden" name="trip_id" value={x.id} />
              <input type="hidden" name="transaction_id" value={id} />
              <input type="hidden" name="remove" value="1" />
              <button aria-label={`Remove from ${x.name}`} className="btn">
                ×
              </button>
            </Form>
          </li>
        ))}
        {bought.map((c) => (
          <li key={c.id} className="flex items-center gap-2 py-1">
            <Link href="/wallet" className="flex-1">
              Bought {c.name || c.issuer} ({fmt(c.amount_cents)})
            </Link>
            <Form action={linkCreditPurchase}>
              <input type="hidden" name="credit_id" value={c.id} />
              <input type="hidden" name="transaction_id" value="" />
              <button aria-label={`Unlink ${c.name || c.issuer}`} className="btn">
                ×
              </button>
            </Form>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2 pb-3 pt-1">
        {trips.some((x) => !x.transaction_ids.includes(id)) && (
          <Form action={setTripTransaction} className="flex gap-2">
            <input type="hidden" name="transaction_id" value={id} />
            <select name="trip_id" required aria-label="Trip" className="input min-w-0 flex-1">
              {trips
                .filter((x) => !x.transaction_ids.includes(id))
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
            <button className="btn">Add to trip</button>
          </Form>
        )}
        {credits.some((c) => !c.transaction_id) && (
          <Form action={linkCreditPurchase} className="flex gap-2">
            <input type="hidden" name="transaction_id" value={id} />
            <select
              name="credit_id"
              required
              aria-label="Wallet credit this bought"
              className="input min-w-0 flex-1"
            >
              {credits
                .filter((c) => !c.transaction_id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name || c.issuer} · {fmt(c.amount_cents)}
                  </option>
                ))}
            </select>
            <button className="btn">This bought it</button>
          </Form>
        )}
        {!trips.length && !credits.length && (
          <p className="text-sm text-muted">
            Add a{" "}
            <Link className="text-accent" href="/trips">
              trip
            </Link>{" "}
            or a{" "}
            <Link className="text-accent" href="/wallet">
              wallet credit
            </Link>{" "}
            to link this charge.
          </p>
        )}
      </div>
    </details>
  );
}

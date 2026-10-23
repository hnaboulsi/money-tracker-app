import { db, all, must } from "@/lib/supabase";
import { dayDiff, fmt, fmtDate, today } from "@/lib/money";
import { paymentWorkflow, paymentState, type Statement } from "@/lib/payments";
import { Form } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import {
  saveCardStatement,
  saveCardPayment,
  deleteCardPayment,
  deleteCardStatement,
} from "@/app/actions";
import { GroupedList, Row, CardArt, StatusPill, Hero, Ledger } from "@/components/ui";
import { LazyDetails, AddPanel, EditPanel, OverflowMenu } from "@/components/disclosure";
import type { Tables } from "@/lib/database.types";

type Account = { id: string; name: string };

export async function cardStatements(card = "") {
  const supabase = await db(),
    now = today();
  const [workflow, credit, payments, colors] = await Promise.all([
    paymentWorkflow(supabase),
    supabase.from("accounts").select("id,name").eq("kind", "credit").order("name").then(must),
    all((f, t) =>
      supabase
        .from("card_payments")
        .select("*, transactions!card_payments_card_transaction_id_fkey(memo)")
        .order("scheduled_on")
        .order("id")
        .range(f, t),
    ),
    supabase.from("cards").select("account_id,name,color").then(must),
  ]);
  const statements = [...workflow.unresolved, ...workflow.current],
    active = statements.filter((s) => paymentState(s).remaining_cents > 0),
    paid = [
      ...new Map(
        [
          ...statements.filter((s) => paymentState(s).remaining_cents === 0),
          ...workflow.history,
        ].map((s) => [s.id, s]),
      ).values(),
    ];
  const toAdd = workflow.upcoming.filter((u) => u.closed);
  const selectedCard = credit.find((account) => account.id === card);
  const next = workflow.upcoming.find((u) => u.account_id === selectedCard?.id && u.closed);
  const linked = new Set(payments.map((p) => p.card_transaction_id).filter(Boolean));
  const unlinked = active.length
    ? must(
        await supabase
          .from("transactions")
          .select("id,account_id,date,memo:display_name,amount_cents")
          .in(
            "account_id",
            active.map((s) => s.account_id),
          )
          .gt("amount_cents", 0)
          .eq("spending_type", "transfer")
          .eq("pending", false)
          .eq("stale", false)
          .is("refund_of", null)
          .gte("date", active.map((s) => s.closes_on).sort()[0])
          .order("date", { ascending: false })
          .limit(100),
      ).filter((t) => !linked.has(t.id))
    : [];
  const row = (s: Statement) => {
    const state = paymentState(s),
      days = Math.round((Date.parse(s.due_on) - Date.parse(now)) / 86400000),
      status =
        state.remaining_cents === 0
          ? "Paid"
          : days < 0
            ? "Overdue"
            : days <= 7
              ? `Due in ${days} days`
              : `Due ${fmtDate(s.due_on)}`;
    return (
      <LazyDetails
        key={s.id}
        summary={
          <Row
            tile={<CardArt color={colors.find((c) => c.account_id === s.account_id)?.color} />}
            title={s.account_name}
            subtitle={`Due ${fmtDate(s.due_on)}${s.autopay === "full" ? " · AutoPay" : ""}`}
            value={fmt(s.balance_cents)}
            caption={
              <StatusPill
                tone={
                  state.remaining_cents === 0
                    ? "green"
                    : days < 0
                      ? "red"
                      : days <= 7
                        ? "orange"
                        : "neutral"
                }
              >
                {status}
              </StatusPill>
            }
            trailing
          />
        }
      >
        <EditPanel
          form={<StatementFields accounts={credit} statement={s} />}
          actions={
            <OverflowMenu>
              <Form action={deleteCardStatement}>
                <input type="hidden" name="id" value={s.id} />
                <button className="ui-destructive">
                  Delete statement (remove its payment records first)
                </button>
              </Form>
            </OverflowMenu>
          }
        >
          {state.remaining_cents > 0 && <Hero label="Unpaid" cents={state.remaining_cents} />}
          <Ledger
            items={[
              { label: "Statement balance", cents: s.balance_cents },
              { label: "Minimum", value: "Not recorded" },
              { label: "Payments made", cents: -s.paid_cents },
            ]}
            total={{ label: "Left", cents: state.remaining_cents }}
          />
          {!s.latest && state.remaining_cents > 0 && (
            <p className="ui-warning">
              Older statement still open; its balance may already be part of the newer one.
            </p>
          )}
          {s.memo && <p className="ui-secondary">{s.memo}</p>}
          <GroupedList compact>
            {payments
              .filter((p) => p.statement_id === s.id)
              .map((p) => (
                <PaymentRow key={p.id} p={p} />
              ))}
          </GroupedList>
          {unlinked
            .filter((t) => t.account_id === s.account_id && t.date > s.closes_on)
            .toSorted((a, b) => dayDiff(a.date, s.due_on) - dayDiff(b.date, s.due_on))
            .slice(0, 3)
            .map((t) => (
              <Form key={t.id} action={saveCardPayment}>
                <input type="hidden" name="statement_id" value={s.id} />
                <input type="hidden" name="amount" value={(t.amount_cents / 100).toFixed(2)} />
                <input type="hidden" name="scheduled_on" value={t.date} />
                <input type="hidden" name="scheduled" value="on" />
                <input type="hidden" name="card_transaction_id" value={t.id} />
                <button className="ui-button">
                  Link {fmt(t.amount_cents)} · {fmtDate(t.date)}
                </button>
              </Form>
            ))}
        </EditPanel>
      </LazyDetails>
    );
  };
  return {
    current: (
      <GroupedList title="Current statements">
        {active.length ? active.map(row) : <Row title="No unpaid statements" />}
      </GroupedList>
    ),
    management: (
      <section aria-label="Statement history and management" className="ui-group">
        <div className="ui-section-header">
          <h2>Statements</h2>
          <AddPanel
            key={selectedCard?.id}
            label="+ Add statement"
            defaultOpen={!!selectedCard}
            id="add"
          >
            <StatementFields accounts={credit} accountId={selectedCard?.id} next={next} />
          </AddPanel>
        </div>
        {(toAdd.length > 0 || paid.length > 0) && (
          <div className="ui-list">
            {toAdd.map((u) => (
              <Row
                key={u.account_id}
                tile={<CardArt color={colors.find((c) => c.account_id === u.account_id)?.color} />}
                title={u.account_name}
                subtitle={`Closed ${new Date(`${u.closes_on}T12:00:00`).toLocaleString("en-US", { month: "short", day: "numeric" })} · not added`}
                value={
                  <AddPanel label="Add" title="Add statement">
                    <StatementFields accounts={credit} accountId={u.account_id} next={u} />
                  </AddPanel>
                }
              />
            ))}
            {paid.length > 0 && (
              <LazyDetails summary={<Row title={`Paid statements (${paid.length})`} trailing />}>
                {paid.map(row)}
              </LazyDetails>
            )}
          </div>
        )}
      </section>
    ),
  };
}

function StatementFields({
  accounts,
  statement: s,
  accountId,
  next,
}: {
  accounts: Account[];
  statement?: Statement;
  accountId?: string;
  next?: { closes_on: string; due_on: string };
}) {
  const fields = (
    <>
      <input type="hidden" name="id" value={s?.id ?? ""} />
      <label className="label col-span-2">
        Card
        <select
          name="account_id"
          required
          defaultValue={s?.account_id ?? accountId ?? ""}
          className="input"
        >
          <option value="">Choose a card</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="label">
        Closed
        <input
          name="closes_on"
          type="date"
          required
          defaultValue={s?.closes_on ?? next?.closes_on}
          className="input"
        />
      </label>
      <label className="label">
        Due
        <input
          name="due_on"
          type="date"
          required
          defaultValue={s?.due_on ?? next?.due_on}
          className="input"
        />
      </label>
      <label className="label">
        Statement balance
        <input
          name="balance"
          required
          inputMode="decimal"
          defaultValue={s ? (s.balance_cents / 100).toFixed(2) : ""}
          className="input"
        />
      </label>
      <label className="label">
        AutoPay
        <select name="autopay" defaultValue={s?.autopay ?? "unknown"} className="input">
          <option value="unknown">Not sure</option>
          <option value="off">Off</option>
          <option value="full">Full balance</option>
        </select>
      </label>
      <label className="label col-span-2">
        Notes
        <input name="memo" defaultValue={s?.memo ?? ""} className="input" />
      </label>
    </>
  );
  return s ? (
    <AutoForm manual action={saveCardStatement} className="mt-3 grid grid-cols-2 gap-2">
      {fields}
    </AutoForm>
  ) : (
    <Form action={saveCardStatement} closeOnSuccess className="mt-3 grid grid-cols-2 gap-2">
      {fields}
      <button className="btn btn-primary col-span-2">Add statement</button>
    </Form>
  );
}

type Payment = Tables<"card_payments"> & { transactions: unknown };
function PaymentRow({ p }: { p: Payment }) {
  return (
    <LazyDetails
      summary={
        <Row
          title={`${p.card_transaction_id ? "Paid" : p.scheduled ? "Scheduled" : "Planned"} ${fmt(p.amount_cents)} · ${fmtDate(p.scheduled_on)}`}
          trailing
        />
      }
    >
      <EditPanel
        form={
          <AutoForm manual action={saveCardPayment} className="ui-form">
            <input type="hidden" name="id" value={p.id} />
            <input type="hidden" name="statement_id" value={p.statement_id} />
            <input type="hidden" name="funding_account_id" value={p.funding_account_id ?? ""} />
            <input type="hidden" name="card_transaction_id" value={p.card_transaction_id ?? ""} />
            <input type="hidden" name="bank_transaction_id" value={p.bank_transaction_id ?? ""} />
            <label className="label">
              Amount
              <input
                name="amount"
                required
                inputMode="decimal"
                defaultValue={(p.amount_cents / 100).toFixed(2)}
                className="input"
              />
            </label>
            <label className="label">
              Date
              <input
                name="scheduled_on"
                type="date"
                required
                defaultValue={p.scheduled_on}
                className="input"
              />
            </label>
            <label className="label">
              Notes
              <input name="memo" defaultValue={p.memo} className="input" />
            </label>
            <label>
              <input type="checkbox" name="scheduled" defaultChecked={p.scheduled} /> Already
              scheduled with the bank
            </label>
          </AutoForm>
        }
        actions={
          <OverflowMenu>
            <Form action={deleteCardPayment}>
              <input type="hidden" name="id" value={p.id} />
              <button className="ui-destructive">Remove payment record</button>
            </Form>
          </OverflowMenu>
        }
      >
        {p.memo && <p className="ui-secondary">{p.memo}</p>}
        <p className="ui-caption">Tracking only; no money is sent.</p>
      </EditPanel>
    </LazyDetails>
  );
}

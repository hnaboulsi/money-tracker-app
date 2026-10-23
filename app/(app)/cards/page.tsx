import { db, must } from "@/lib/supabase";
import { fmt, fmtDate, today } from "@/lib/money";
import { nextFeeDate } from "@/lib/periods";
import { Form } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { saveCard, removeRecord } from "@/app/actions";
import { loadCards } from "@/lib/cards";
import { PageHeader, GroupedList, Row, CardArt, Ledger } from "@/components/ui";
import { AddPanel, LazyDetails, EditPanel, OverflowMenu } from "@/components/disclosure";
import { cardStatements } from "@/components/card-statements";
import { CardColor } from "@/components/card-color";

export default async function Cards({ searchParams }: PageProps<"/cards">) {
  const { card } = await searchParams;
  const statementSections = cardStatements(typeof card === "string" ? card : "");
  const supabase = await db();
  const [{ cards }, accounts] = await Promise.all([
    loadCards(supabase),
    supabase.from("accounts").select("id,name,kind,hidden").order("name").then(must),
  ]);
  const statements = await statementSections;
  const now = today(),
    open = cards.filter((c) => !c.closed_on),
    closed = cards.filter((c) => c.closed_on);
  const row = (c: (typeof cards)[number]) => (
    <LazyDetails
      key={c.id}
      id={`card-${c.id}`}
      summary={
        <Row
          tile={<CardArt color={c.color} closed={!!c.closed_on} />}
          title={<span className={c.closed_on ? "ui-dim" : ""}>{c.name}</span>}
          subtitle={
            c.closed_on
              ? `Closed ${fmtDate(c.closed_on)}`
              : c.open_date
                ? `Opened ${fmtDate(c.open_date)}`
                : undefined
          }
          value={c.closed_on ? undefined : c.annual_fee_cents ? fmt(c.annual_fee_cents) : undefined}
          caption={
            !c.closed_on
              ? c.annual_fee_cents === 0
                ? "No annual fee"
                : c.fee_date
                  ? `renews ${fmtDate(nextFeeDate(now, c.fee_date))}`
                  : "Fee date unknown"
              : undefined
          }
          trailing
        />
      }
    >
      <EditPanel
        form={
          <CardForm
            card={c}
            accounts={accounts.filter(
              (a) => a.id === c.account_id || (a.kind === "credit" && !a.hidden),
            )}
          />
        }
        actions={
          <OverflowMenu>
            <Form action={removeRecord}>
              <input type="hidden" name="table" value="cards" />
              <input type="hidden" name="id" value={c.id} />
              <button className="ui-destructive">Remove card</button>
            </Form>
          </OverflowMenu>
        }
      >
        <Ledger
          items={[
            { label: "Fees minus cash received", cents: c.value.net_cost_cents },
            ...(c.value.fee_missing_cents
              ? [{ label: "Annual fee not recorded", cents: c.value.fee_missing_cents }]
              : []),
            { label: "Credits used", cents: c.value.credits_cents },
            {
              label: "Bonus",
              value:
                c.bonus_points == null
                  ? "Not recorded"
                  : `${c.bonus_points.toLocaleString()} ${c.bonus_program}`,
            },
          ]}
        />
        {c.memo && <p className="ui-secondary">{c.memo}</p>}
      </EditPanel>
    </LazyDetails>
  );
  return (
    <div className="ui-page">
      <PageHeader
        title="Cards"
        summary={
          <>
            <strong>
              {open.length} open card{open.length === 1 ? "" : "s"}
            </strong>
            {closed.length > 0 && <>, and {closed.length} closed</>}.
          </>
        }
        actions={
          <AddPanel label="+ Add card">
            <CardForm accounts={accounts.filter((a) => a.kind === "credit" && !a.hidden)} />
          </AddPanel>
        }
      />
      {statements.current}
      <GroupedList title="Open">
        {open.length ? open.map(row) : <Row title="No open cards" />}
      </GroupedList>
      {closed.length > 0 && <GroupedList title="Closed">{closed.map(row)}</GroupedList>}
      {statements.management}
    </div>
  );
}

type Card = {
  color: string;
  id: string;
  name: string;
  account_id: string | null;
  annual_fee_cents: number | null;
  memo: string;
  fee_date: string | null;
  open_date: string | null;
  closed_on: string | null;
  bonus_points: number | null;
  bonus_program: string;
  bonus_on: string | null;
  bonus_min_spend_cents: number | null;
  bonus_deadline: string | null;
};

function CardForm({ card, accounts }: { card?: Card; accounts: { id: string; name: string }[] }) {
  const F = card ? AutoForm : Form; // editing saves itself; adding a card waits for the button
  return (
    <F action={saveCard} closeOnSuccess={!card} className="mt-3 grid grid-cols-2 gap-3 text-sm">
      <input type="hidden" name="id" value={card?.id ?? ""} />
      <label className="label">
        Name
        <input name="name" required defaultValue={card?.name} className="input" />
      </label>
      <label className="label">
        Annual fee
        <input
          name="annual_fee"
          inputMode="decimal"
          placeholder="Unknown"
          defaultValue={
            card?.annual_fee_cents == null ? "" : (card.annual_fee_cents / 100).toFixed(2)
          }
          className="input"
        />
      </label>
      <label className="label">
        Fee posts on
        <input name="fee_date" type="date" defaultValue={card?.fee_date ?? ""} className="input" />
      </label>
      <label className="label">
        Opened
        <input
          name="open_date"
          type="date"
          defaultValue={card?.open_date ?? ""}
          className="input"
        />
      </label>
      <label className="label">
        Account
        <select name="account_id" defaultValue={card?.account_id ?? ""} className="input">
          <option value="">—</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="label">
        Closed on
        <input
          name="closed_on"
          type="date"
          defaultValue={card?.closed_on ?? ""}
          className="input"
        />
      </label>
      <CardColor color={card?.color} name={card?.name ?? "New card"} />
      <details className="col-span-2">
        <summary className="ui-disclosure-summary list-none min-h-11 cursor-pointer text-muted">
          Sign-up bonus
        </summary>
        <div className="grid grid-cols-2 gap-3">
          <label className="label">
            Points
            <input
              name="bonus_points"
              inputMode="numeric"
              defaultValue={card?.bonus_points ?? ""}
              className="input"
            />
          </label>
          <label className="label">
            Program
            <input
              name="bonus_program"
              defaultValue={card?.bonus_program ?? ""}
              placeholder="Rewards program"
              className="input"
            />
          </label>
          <label className="label">
            Minimum spend
            <input
              name="bonus_min_spend"
              inputMode="decimal"
              defaultValue={
                card?.bonus_min_spend_cents == null
                  ? ""
                  : (card.bonus_min_spend_cents / 100).toFixed(2)
              }
              className="input"
            />
          </label>
          <label className="label">
            Spend by
            <input
              name="bonus_deadline"
              type="date"
              defaultValue={card?.bonus_deadline ?? ""}
              className="input"
            />
          </label>
          <label className="label">
            Received
            <input
              name="bonus_on"
              type="date"
              defaultValue={card?.bonus_on ?? ""}
              className="input"
            />
          </label>
        </div>
      </details>
      <label className="label col-span-2">
        History and notes
        <textarea
          name="memo"
          defaultValue={card?.memo ?? ""}
          rows={3}
          placeholder="Product changes, fee notes…"
          className="input py-2"
        />
      </label>
      {!card && <button className="btn btn-primary col-span-2">Add card</button>}
    </F>
  );
}

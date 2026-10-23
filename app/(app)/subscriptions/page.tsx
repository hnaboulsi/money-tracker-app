import { db } from "@/lib/supabase";
import { fmt, fmtDate, today } from "@/lib/money";
import { Form } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { saveSubscription, removeRecord } from "@/app/actions";
import { loadSubscriptions, renewalLabel } from "@/lib/subscriptions";
import { PageHeader, Hero, GroupedList, Row, IconTile, Ledger, StatusPill } from "@/components/ui";
import { AddPanel, LazyDetails, EditPanel, OverflowMenu } from "@/components/disclosure";

type Sub = {
  id: string;
  name: string;
  amount_cents: number;
  interval: string;
  match: string;
  cancelled_on: string | null;
};

function Fields({ subscription }: { subscription?: Sub }) {
  return (
    <>
      <input type="hidden" name="id" value={subscription?.id ?? ""} />
      <label className="label col-span-2">
        Name
        <input
          name="name"
          required
          maxLength={200}
          defaultValue={subscription?.name}
          className="input"
        />
      </label>
      <label className="label">
        Price
        <input
          name="amount"
          required
          inputMode="decimal"
          defaultValue={subscription ? (subscription.amount_cents / 100).toFixed(2) : ""}
          className="input"
        />
      </label>
      <label className="label">
        Billing
        <select
          name="interval"
          defaultValue={subscription?.interval ?? "monthly"}
          className="input"
        >
          <option value="monthly">Monthly</option>
          <option value="yearly">Yearly</option>
        </select>
      </label>
      <label className="label col-span-2">
        Matches
        <input
          name="match"
          maxLength={200}
          defaultValue={subscription?.match ?? ""}
          placeholder="Words from the bank text, e.g. netflix"
          className="input"
        />
      </label>
      <label className="label col-span-2">
        Cancelled on
        <input
          name="cancelled_on"
          type="date"
          defaultValue={subscription?.cancelled_on ?? ""}
          className="input"
        />
      </label>
      {!subscription && <button className="btn btn-primary col-span-2">Add subscription</button>}
    </>
  );
}

export default async function Subscriptions() {
  const { rows, annual } = await loadSubscriptions(await db()),
    now = today();
  const sorted = rows.toSorted(
    (a, b) =>
      Number(a.ended) - Number(b.ended) || (a.next ?? "9999").localeCompare(b.next ?? "9999"),
  );
  return (
    <div className="ui-page">
      <PageHeader
        title="Subscriptions"
        actions={
          <AddPanel label="+ Add subscription">
            <Form closeOnSuccess action={saveSubscription} className="ui-form">
              <Fields />
            </Form>
          </AddPanel>
        }
      />
      <Hero
        label="Monthly total"
        cents={Math.round(annual / 12)}
        subline={`${fmt(annual)} a year`}
      />
      <GroupedList>
        {sorted.map((r) => {
          const days = r.next
            ? Math.round((Date.parse(r.next) - Date.parse(now)) / 86400000)
            : null;
          const renewal = renewalLabel(
            { cancelled: !!r.s.cancelled_on, ended: r.ended, next: r.next },
            now,
          );
          return (
            <LazyDetails
              key={r.s.id}
              summary={
                <Row
                  tile={<IconTile name={r.s.name} kind="subscription" />}
                  title={r.s.name}
                  subtitle={
                    !r.s.cancelled_on && days != null && days <= 3 ? (
                      <StatusPill tone="orange">{renewal}</StatusPill>
                    ) : (
                      renewal
                    )
                  }
                  value={fmt(Math.round(r.s.amount_cents / (r.s.interval === "yearly" ? 12 : 1)))}
                  caption="a month"
                  trailing
                />
              }
            >
              <EditPanel
                form={
                  <AutoForm manual action={saveSubscription} className="ui-form">
                    <Fields subscription={r.s} />
                  </AutoForm>
                }
                actions={
                  <OverflowMenu>
                    <Form action={removeRecord}>
                      <input type="hidden" name="table" value="subscriptions" />
                      <input type="hidden" name="id" value={r.s.id} />
                      <button className="ui-destructive">Remove subscription</button>
                    </Form>
                  </OverflowMenu>
                }
              >
                <Ledger
                  items={r.charges.map((t) => ({
                    label: `${fmtDate(t.date)} · ${t.accounts?.name ?? "Account"}`,
                    cents: -t.amount_cents,
                  }))}
                />
              </EditPanel>
            </LazyDetails>
          );
        })}
      </GroupedList>
    </div>
  );
}

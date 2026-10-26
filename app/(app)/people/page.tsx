import Link from "next/link";
import { db, must } from "@/lib/supabase";
import { fmt, fmtDate, oweLabel as label, pledgeLabel } from "@/lib/money";
import { paymentsToMatch } from "@/lib/reimburse";
import { Form } from "@/components/form";
import { addIou, dismissMatch } from "@/app/actions";
import { AddPanel } from "@/components/disclosure";
import { PageHeader } from "@/components/ui";

export default async function People() {
  const supabase = await db();
  const [people, toMatch] = await Promise.all([
    supabase.from("person_balances").select("*").order("name").then(must),
    paymentsToMatch(supabase),
  ]);
  return (
    <div className="ui-page">
      <PageHeader
        title="People"
        actions={
          <AddPanel label="+ Add IOU">
            <Form closeOnSuccess action={addIou} className="ui-form">
              <div>
                <label className="label">
                  Person
                  <input name="person" required className="input" />
                </label>
              </div>
              <label className="label">
                Amount
                <input
                  name="amount"
                  required
                  inputMode="decimal"
                  placeholder="0.00"
                  className="input"
                />
              </label>
              <label className="label">
                Memo
                <input name="memo" className="input" />
              </label>
              <div className="ui-actions">
                <label className="ui-check">
                  <input type="checkbox" name="owes_me" defaultChecked /> Owes me
                </label>
                <label className="ui-check">
                  <input type="checkbox" name="pledge" /> Pledge
                </label>
              </div>
              <button className="btn btn-primary">Add IOU</button>
            </Form>
          </AddPanel>
        }
      />
      {!people.length ? (
        <p className="empty">No one yet. Add an IOU and the person appears here.</p>
      ) : (
        <ul className="group-list">
          {people.map((p) => (
            <li key={p.id}>
              <Link href={`/people/${p.id}`} className="group-row">
                <span className="flex-1 font-medium">{p.name}</span>
                <span className="text-right">
                  <span className={`block tabular-nums ${p.balance_cents ? "" : "text-muted"}`}>
                    {label(p.balance_cents ?? 0, !!p.settled_at)}
                  </span>
                  {!!p.pledged_cents && (
                    <span className="block text-xs text-muted">{pledgeLabel(p.pledged_cents)}</span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {toMatch.length > 0 && (
        <section>
          <h2 className="h2">Payments to match</h2>
          <ul className="group-list">
            {toMatch.map((t) => (
              <li key={t.id} className="flex items-center">
                <Link
                  href={
                    t.suggested_person
                      ? `/t/${t.id}?person=${encodeURIComponent(t.suggested_person)}`
                      : `/t/${t.id}`
                  }
                  className="group-row min-w-0 flex-1"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{t.memo}</span>
                    <span className="text-xs text-muted">
                      {fmtDate(t.date)}
                      {t.suggested_person ? ` · maybe ${t.suggested_person}` : ""}
                    </span>
                  </span>
                  <span className="tabular-nums">{fmt(t.amount_cents)}</span>
                </Link>
                <Form action={dismissMatch} className="shrink-0 pr-2">
                  <input type="hidden" name="id" value={t.id} />
                  <button className="btn" aria-label={`Dismiss ${t.memo}`}>
                    Dismiss
                  </button>
                </Form>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

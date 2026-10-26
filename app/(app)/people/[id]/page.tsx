import Link from "next/link";
import { notFound } from "next/navigation";
import { reconcileShares } from "@/lib/iou-reconciliation";
import { all as pages, db, maybe, must } from "@/lib/supabase";
import { addDays, fmt, fmtDate, oweLabel as label, pledgeLabel, today } from "@/lib/money";
import { Form } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { activityLabel } from "@/lib/reimburse";
import { addIou, deleteIou, editIou, editPerson, settleUp } from "@/app/actions";
import { RecordPayment } from "@/components/record-payment";
import { AddPanel } from "@/components/disclosure";
import { PageHeader } from "@/components/ui";
import { likelyPayments } from "@/lib/repayments";
import { z } from "zod";

export default async function Person({ params, searchParams }: PageProps<"/people/[id]">) {
  const { id } = await params;
  const target = (await searchParams)?.purchase;
  if (!z.uuid().safeParse(id).success) notFound();
  const supabase = await db();
  const p = maybe(await supabase.from("person_balances").select("*").eq("id", id).maybeSingle());
  if (!p) notFound();
  const [all, raw] = await Promise.all([
    pages((from, to) =>
      supabase
        .from("ious")
        .select(
          "id, date, amount_cents, memo, transaction_id, payment_id, cash, pledge, is_settlement",
        )
        .eq("person_id", id)
        .order("date")
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    pages((from, to) =>
      supabase
        .from("iou_status")
        .select("purchase_id, owed_cents, repaid_cents, status")
        .eq("person_id", id)
        .neq("status", "paid")
        .order("purchase_id")
        .range(from, to),
    ),
  ]);
  const ious = all.filter((i) => !i.pledge),
    pledges = all.filter((i) => i.pledge);
  const { open, through, ambiguous } = reconcileShares(ious, raw, p.balance_cents ?? 0);
  const memos = new Map(ious.filter((i) => i.amount_cents > 0).map((i) => [i.transaction_id, i]));
  const owed = open
    .map((o) => ({
      ...o,
      date: memos.get(o.purchase_id)?.date ?? "",
      memo: memos.get(o.purchase_id)?.memo || "Purchase",
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const left = (o: (typeof owed)[number]) => (o.owed_cents ?? 0) - (o.repaid_cents ?? 0);
  const rows = ious.reduce<((typeof ious)[number] & { run: number })[]>(
    (acc, i) => [...acc, { ...i, run: (acc.at(-1)?.run ?? 0) + i.amount_cents }],
    [],
  );
  const bal = p.balance_cents ?? 0;
  // Likely settling payments: money moving the right way in the last 120 days that names them or matches the balance.
  const first = (p.name ?? "").split(" ")[0].replace(/[%_,()]/g, "");
  const focus = typeof target === "string" ? target : undefined;
  const recording = bal > 0 && owed.length > 0;
  const likely = recording ? await likelyPayments(supabase, p.name ?? "") : [];
  const payments =
    bal && !recording
      ? must(
          await supabase
            .from("transactions")
            .select("id, date, memo:display_name, amount_cents")
            .eq("pending", false)
            .eq("stale", false)
            .is("refund_of", null)
            .gte("date", addDays(today(), -120))
            [bal > 0 ? "gt" : "lt"]("amount_cents", 0)
            .or(`${first ? `display_name.ilike.%${first}%,` : ""}amount_cents.eq.${bal}`)
            .order("date", { ascending: false })
            .limit(20),
        )
      : [];
  return (
    <div className="ui-page">
      <PageHeader
        title={p.name ?? "Person"}
        actions={
          <AddPanel label="+ Add entry">
            <Form closeOnSuccess action={addIou} className="ui-form">
              <input type="hidden" name="person_id" value={id} />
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
              <button className="btn btn-primary">Add entry</button>
            </Form>
          </AddPanel>
        }
      />
      <section className="flex flex-col gap-3">
        <p className="text-xl font-semibold tabular-nums first-letter:uppercase">
          {label(bal, !!p.settled_at)}
        </p>
        {!recording && bal !== 0 && (
          <Form action={settleUp} className="flex flex-col gap-2">
            <input type="hidden" name="person_id" value={id} />
            <input type="hidden" name="balance" value={bal} />
            <label className="label">
              Paid with
              <select
                name="transaction_id"
                defaultValue={payments.find((t) => t.amount_cents === bal)?.id ?? "cash"}
                className="input"
              >
                <option value="cash">Cash or an account that isn&apos;t synced</option>
                <option value="">Forgive the remaining balance</option>
                {payments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {fmtDate(t.date)} · {t.memo} · {fmt(t.amount_cents)}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn btn-primary w-full">Settle up ({fmt(Math.abs(bal))})</button>
          </Form>
        )}
        {through && (
          <p className="text-sm text-muted">
            Balance was zero on {fmtDate(through)}. Earlier purchases remain in Activity.
          </p>
        )}
        {ambiguous && (
          <p className="text-sm ui-attention">
            Other entries offset these purchases. Only the net balance above is outstanding. Check
            Activity before matching a payment.
          </p>
        )}
        {recording && (
          <RecordPayment
            ambiguous={ambiguous}
            key={JSON.stringify([bal, focus, open, ambiguous])}
            focus={focus}
            personId={id}
            balance={bal}
            title={
              ambiguous ? "Purchases not fully paid back" : focus ? "Match repayment" : "Still owed"
            }
            likely={likely}
            owed={owed.map((o) => ({
              purchase_id: o.purchase_id!,
              memo: o.memo,
              date: o.date,
              left_cents: left(o),
              status:
                o.status === "partial"
                  ? `Partly paid · ${fmt(o.repaid_cents ?? 0)} of ${fmt(o.owed_cents ?? 0)}`
                  : "Unpaid",
            }))}
          />
        )}
      </section>
      {!recording && owed.length > 0 && (
        <section>
          <h2 className="h2">Purchases not fully paid back</h2>
          <ul className="group-list text-sm">
            {owed.map((o) => (
              <li key={o.purchase_id} className="group-row">
                <Link href={`/t/${o.purchase_id}`} className="min-w-0 flex-1">
                  <span className="block truncate">{o.memo}</span>
                  <span className="text-xs text-muted">{o.date && fmtDate(o.date)}</span>
                </Link>
                <span className="text-xs text-muted">
                  {o.status === "partial"
                    ? `Partly paid · ${fmt(o.repaid_cents ?? 0)} of ${fmt(o.owed_cents ?? 0)}`
                    : "Unpaid"}
                </span>
                <span className="w-20 text-right tabular-nums">{fmt(left(o))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {rows.length > 0 && (
        <section>
          <h2 className="h2">Activity</h2>
          <ul className="group-list text-sm">
            {rows.toReversed().map((i) => {
              const type = activityLabel(i);
              const displayType =
                type === "Paid" ? "I paid" : type === "Repaid" ? "Paid me back" : type;
              const caption = `${fmtDate(i.date)} · ${displayType}`;
              return (
                <li key={i.id}>
                  <details>
                    <summary className="ui-edit-row">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{i.memo || displayType}</span>
                        <span className="block truncate text-xs text-muted">{caption}</span>
                      </span>
                      <span className="tabular-nums">{fmt(i.amount_cents)}</span>
                    </summary>
                    <div className="ui-detail flex flex-col gap-2">
                      <p className="flex justify-between gap-2 text-muted">
                        <span>Running balance</span>
                        <span className="tabular-nums">{fmt(i.run)}</span>
                      </p>
                      {i.transaction_id && (
                        <Link href={`/t/${i.transaction_id}`} className="ui-text-link">
                          Open transaction
                        </Link>
                      )}
                      <details>
                        <summary className="ui-disclosure-summary list-none cursor-pointer">
                          Edit
                        </summary>
                        <IouEdit i={i} />
                      </details>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {pledges.length > 0 && (
        <section>
          <h2 className="h2">Pledges</h2>
          <p className="mb-2 px-1 text-xs text-muted">Promises, not counted as owed.</p>
          <ul className="group-list text-sm">
            {pledges.map((i) => (
              <li key={i.id}>
                <details>
                  <summary className="ui-edit-row">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{i.memo || "Pledge"}</span>
                      <span className="block text-xs text-muted">{fmtDate(i.date)}</span>
                    </span>
                    <span className="tabular-nums">{pledgeLabel(i.amount_cents)}</span>
                  </summary>
                  <div className="ui-detail flex flex-col gap-2">
                    <IouEdit i={i} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}
      <details className="ui-group">
        <summary className="ui-disclosure-summary list-none min-h-11 cursor-pointer text-sm">
          Edit name
        </summary>
        <AutoForm manual action={editPerson} className="ui-detail flex flex-wrap items-end gap-2">
          <input type="hidden" name="id" value={id} />
          <label className="label">
            Name
            <input name="name" required defaultValue={p.name ?? ""} className="input" />
          </label>
        </AutoForm>
      </details>
    </div>
  );
}

function IouEdit({ i }: { i: { id: string; amount_cents: number; date: string; memo: string } }) {
  return (
    <>
      <p className="text-xs text-muted">
        Positive means they owe you; negative means you owe them or they paid you back. Existing
        links stay attached.
      </p>
      <AutoForm action={editIou} className="mt-2 grid grid-cols-2 gap-2">
        <input type="hidden" name="id" value={i.id} />
        <label className="label">
          Amount
          <input
            name="amount"
            required
            inputMode="decimal"
            defaultValue={(i.amount_cents / 100).toFixed(2)}
            className="input"
          />
        </label>
        <label className="label">
          Date
          <input name="date" required type="date" defaultValue={i.date} className="input" />
        </label>
        <label className="label col-span-2">
          Memo
          <input name="memo" defaultValue={i.memo} className="input" />
        </label>
      </AutoForm>
      <Form action={deleteIou}>
        <input type="hidden" name="person_page" value="1" />
        <input type="hidden" name="id" value={i.id} />
        <button className="btn-danger">Remove entry (kept in Archive)</button>
      </Form>
    </>
  );
}

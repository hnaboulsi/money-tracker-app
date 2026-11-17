import { LazyDetails, EditPanel, AddPanel, OverflowMenu } from "@/components/disclosure";
import { Hero, GroupedList, Row, IconTile, StatusPill, Ledger } from "@/components/ui";
import Link from "next/link";
import type { Tables } from "@/lib/database.types";
import { all, db, maybe } from "@/lib/supabase";
import { fmt, fmtDate, today } from "@/lib/money";
import { followupCandidates, receiptCandidates } from "@/lib/review";
import { Form } from "./form";
import { AutoForm } from "./auto-form";
import { closeFollowup, editFollowup, reconcileReceipt, undoReceipt } from "@/app/actions";

export async function Followups({ purchaseId }: { purchaseId?: string }) {
  const supabase = await db();
  const [rows, settings] = await Promise.all([
    all((f, t) => {
      let q = supabase
        .from("followup_status")
        .select("*")
        .order("closed")
        .order("due_on")
        .order("id");
      if (purchaseId) q = q.eq("purchase_id", purchaseId);
      return q.range(f, t);
    }),
    supabase.from("app_settings").select("show_completed_followups").maybeSingle().then(maybe),
  ]);
  if (!rows.length) return null;
  const receipts: Tables<"followup_receipt_links">[] = [];
  for (let i = 0; i < rows.length; i += 100) {
    receipts.push(
      ...(await all((from, to) =>
        supabase
          .from("followup_receipt_links")
          .select("*")
          .in(
            "followup_id",
            rows.slice(i, i + 100).map((f) => f.id),
          )
          .order("followup_id")
          .order("transaction_id")
          .order("credit_use_id")
          .range(from, to),
      )),
    );
  }
  const receiptGroups = Map.groupBy(receipts, (r) => r.followup_id);
  const earliest = new Map<string, { date: string; purchase_ids: string[] }>();
  for (const f of rows.filter((f) => !f.closed && f.received_cents < f.expected_cents)) {
    const key = f.refund_kind === "reimbursement" ? "*" : f.purchase_account_id;
    const prev = earliest.get(key);
    earliest.set(key, {
      date: [prev?.date ?? f.purchase_date, f.purchase_date].sort()[0],
      purchase_ids: [...(prev?.purchase_ids ?? []), f.purchase_id],
    });
  }
  const candidatesByAccount = new Map(
    await Promise.all(
      [...earliest].map(
        async ([account_id, { date, purchase_ids }]) =>
          [
            account_id,
            await receiptCandidates(supabase, {
              account_id: account_id === "*" ? undefined : account_id,
              date,
              purchase_ids,
            }),
          ] as const,
      ),
    ),
  );
  const isDone = (f: (typeof rows)[number]) => f.closed || f.received_cents >= f.expected_cents;
  const pending = rows.filter((f) => !isDone(f)),
    done = rows.filter(isDone);
  const row = (f: (typeof rows)[number]) => {
    const receipts = Map.groupBy(receiptGroups.get(f.id) ?? [], (r) => r.transaction_id),
      days = Math.round((Date.parse(f.due_on) - Date.parse(today())) / 86400000);
    const complete = isDone(f);
    const candidates = followupCandidates(
      candidatesByAccount.get(f.refund_kind === "reimbursement" ? "*" : f.purchase_account_id) ??
        [],
      f,
    );
    const kind = f.refund_kind === "reimbursement" ? "reimbursement" : "refund";
    return (
      <LazyDetails
        key={f.id}
        accordion
        summary={
          <Row
            tile={<IconTile name={f.purchase_memo} kind="refund" />}
            title={`${f.purchase_memo} ${kind}`}
            subtitle={`${f.purchase_memo} · due ${fmtDate(f.due_on)}${f.received_cents > 0 && f.received_cents < f.expected_cents ? ` · ${fmt(f.received_cents)} received` : ""}`}
            value={fmt(f.expected_cents)}
            caption={
              <StatusPill
                tone={complete ? "green" : days < 0 ? "red" : days <= 7 ? "orange" : "neutral"}
              >
                {complete
                  ? "Received"
                  : days < 0
                    ? "Overdue"
                    : days <= 7
                      ? `Due in ${days} days`
                      : `Due ${fmtDate(f.due_on)}`}
              </StatusPill>
            }
            trailing
          />
        }
      >
        <EditPanel
          form={
            <AutoForm manual action={editFollowup} className="ui-form">
              <input type="hidden" name="id" value={f.id} />
              <label className="label">
                Expected amount
                <input
                  name="amount"
                  inputMode="decimal"
                  required
                  defaultValue={(f.expected_cents / 100).toFixed(2)}
                  className="input"
                />
              </label>
              <label className="label">
                Due
                <input
                  name="due_on"
                  type="date"
                  required
                  defaultValue={f.due_on}
                  className="input"
                />
              </label>
              <label className="label">
                Notes
                <input name="memo" defaultValue={f.memo} className="input" />
              </label>
            </AutoForm>
          }
          actions={
            <>
              {!complete && (
                <AddPanel label="Link money received">
                  {candidates.length ? (
                    <Form closeOnSuccess action={reconcileReceipt} className="ui-form">
                      <input type="hidden" name="followup_id" value={f.id} />
                      <label className="label">
                        Money received
                        <select name="transaction_id" required className="input">
                          <option value="">Choose a transaction</option>
                          {candidates.map((c) => (
                            <option key={c.id} value={c.id}>
                              {fmtDate(c.date)} {c.memo} {fmt(c.amount_cents)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button className="ui-button ui-button-primary">Link</button>
                    </Form>
                  ) : (
                    <p className="ui-secondary">
                      No unlinked money in{kind === "refund" ? " on this account" : ""} since{" "}
                      {fmtDate(f.purchase_date)} yet. It will show up here once it posts.
                    </p>
                  )}
                </AddPanel>
              )}
              <OverflowMenu>
                {[...receipts].map(([id, links]) => (
                  <Form key={id} action={undoReceipt}>
                    <input type="hidden" name="followup_id" value={f.id} />
                    <input type="hidden" name="transaction_id" value={id} />
                    <button className="ui-destructive">
                      Unlink {fmt(links.reduce((total, r) => total + r.amount_cents, 0))} received
                    </button>
                  </Form>
                ))}
                <Form action={closeFollowup}>
                  <input type="hidden" name="id" value={f.id} />
                  <input type="hidden" name="closed" value={f.closed ? "false" : "true"} />
                  <button>{f.closed ? "Reopen" : "Stop tracking"}</button>
                </Form>
              </OverflowMenu>
            </>
          }
        >
          <Ledger
            items={[
              { label: "Expected", cents: f.expected_cents },
              { label: "Received", cents: f.received_cents },
            ]}
            total={{ label: "Left", cents: Math.max(0, f.expected_cents - f.received_cents) }}
          />
          {f.memo && <p className="ui-secondary">{f.memo}</p>}
          <Link href={`/t/${f.purchase_id}`} className="ui-text-link">
            Open purchase
          </Link>
        </EditPanel>
      </LazyDetails>
    );
  };
  return (
    <>
      {!purchaseId && (
        <Hero
          label="Expected refunds & reimbursements"
          cents={pending.reduce((s, f) => s + Math.max(0, f.expected_cents - f.received_cents), 0)}
          subline={`${pending.length} pending`}
        />
      )}
      <GroupedList>
        {pending.length ? pending.map(row) : <Row title="No pending refunds or reimbursements" />}
      </GroupedList>
      {done.length > 0 && (
        <LazyDetails
          defaultOpen={settings?.show_completed_followups ?? false}
          summary={`Done (${done.length})`}
        >
          <GroupedList compact>{done.map(row)}</GroupedList>
        </LazyDetails>
      )}
    </>
  );
}

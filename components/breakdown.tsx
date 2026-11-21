import Link from "next/link";
import { fmt } from "@/lib/money";
import { StatusPill } from "@/components/ui";
import type { Breakdown } from "@/lib/reimburse";

const STATUS: Record<string, string> = { unpaid: "Unpaid", partial: "Partly paid", paid: "Paid" };

// Original cost, money already back, money still expected, and what it will cost you once everything arrives.
export function BreakdownCard({ b, title }: { b: Breakdown; title?: string }) {
  const badge = b.possible_overlap
    ? "Review repayment"
    : b.owed_open
      ? "Awaiting repayment"
      : b.expected
        ? "Awaiting credit"
        : "Settled";
  const row = "flex items-baseline justify-between gap-3 py-1";
  return (
    <section className="card">
      <div className="flex items-center justify-between gap-3 border-b border-line pb-2">
        <h2 className="min-w-0 truncate font-medium">{title ?? "What this cost you"}</h2>
        <StatusPill tone={b.owed_open || b.expected ? "orange" : "green"}>{badge}</StatusPill>
      </div>
      <dl className="pt-1 text-sm">
        <div className={row}>
          <dt>{title ? "Original purchases" : "Original purchase"}</dt>
          <dd className="font-medium tabular-nums">{fmt(b.original)}</dd>
        </div>
        {b.credits > 0 && (
          <div className={row}>
            <dt>Credits received</dt>
            <dd className="tabular-nums text-emerald-500">−{fmt(b.credits)}</dd>
          </div>
        )}
        {b.reimbursed > 0 && (
          <div className={row}>
            <dt>Paid back to you</dt>
            <dd className="tabular-nums text-emerald-500">−{fmt(b.reimbursed)}</dd>
          </div>
        )}
        {b.expected > 0 && (
          <div className={row}>
            <dt>Credits expected</dt>
            <dd className="tabular-nums text-muted">−{fmt(b.expected)}</dd>
          </div>
        )}
        {b.people.map((o) => (
          <div key={o.person} className={row}>
            <dt>
              {o.person_id ? (
                <Link href={`/people/${o.person_id}`} className="underline">
                  {o.person}
                </Link>
              ) : (
                o.person
              )}{" "}
              {o.open_cents ? "owes" : "owed"}{" "}
              <span className="text-xs text-muted">· {STATUS[o.status] ?? o.status}</span>
            </dt>
            <dd className={`tabular-nums ${o.open_cents ? "font-medium" : "text-muted"}`}>
              {fmt(o.open_cents || o.owed_cents)}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-line pt-2">
        <span className="font-medium">Projected personal cost</span>
        <span
          className={`text-lg font-semibold tabular-nums ${b.projected_max <= 0 ? "text-emerald-500" : ""}`}
        >
          {b.projected === null
            ? `${fmt(b.projected_min)} – ${fmt(b.projected_max)}`
            : fmt(b.projected)}
        </span>
      </div>
      {b.possible_overlap > 0 && (
        <p className="mt-1 text-xs text-muted">
          A linked reimbursement may cover an open IOU. Review the repayment before recording it.
        </p>
      )}
      {(b.projected !== b.actual || b.possible_overlap > 0) && (
        <p className="mt-1 text-xs text-muted">
          Assumes expected credits and repayments arrive. Actual cost so far: {fmt(b.actual)}.
        </p>
      )}
    </section>
  );
}

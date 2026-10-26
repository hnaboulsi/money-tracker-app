"use client";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { Form } from "@/components/form";
import { fmt, fmtDate } from "@/lib/money";
import { findPayments, recordPayment } from "@/app/actions";
import type { PaymentOption } from "@/lib/repayments";

export type Owed = {
  purchase_id: string;
  memo: string;
  date: string;
  left_cents: number;
  status: string;
};
type Source = "bank" | "cash" | "forgive";

export function RecordPayment({
  personId,
  balance,
  owed,
  likely,
  title,
  focus,
  ambiguous,
}: {
  ambiguous?: boolean;
  focus?: string;
  personId: string;
  balance: number;
  owed: Owed[];
  likely: PaymentOption[];
  title: string;
}) {
  const total = (ids: Set<string>) =>
    owed.filter((o) => ids.has(o.purchase_id)).reduce((t, o) => t + o.left_cents, 0);
  const [picked, setPicked] = useState(
    () =>
      new Set(
        owed
          .filter((o) => !ambiguous && (!focus || o.purchase_id === focus))
          .map((o) => o.purchase_id),
      ),
  );
  const [amount, setAmount] = useState(() => (total(picked) / 100).toFixed(2));

  const [source, setSource] = useState<Source>("bank");
  const [payment, setPayment] = useState<PaymentOption | undefined>();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PaymentOption[] | null>(null);
  const [searching, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPayment(undefined);
    setPicked(next);
    setAmount((total(next) / 100).toFixed(2));
  };
  const search = (text: string) => {
    setPayment(undefined);
    setQ(text);
    clearTimeout(timer.current);
    if (!text.trim()) {
      setResults(null);
      return;
    }
    timer.current = setTimeout(
      () =>
        start(async () => {
          try {
            setResults(await findPayments(text));
            setFailed(false);
          } catch {
            setResults([]);
            setFailed(true);
          }
        }),
      250,
    );
  };
  const shown = results ?? likely;
  const cents = Math.round(Number(amount.replace(/[$,]/g, "")) * 100) || 0;
  const limit = Math.min(balance, total(picked));
  const short = source === "bank" && payment && cents > payment.remaining_cents;

  return (
    <>
      <h2 className="h2">{title}</h2>
      {focus && !owed.some((o) => o.purchase_id === focus) && (
        <p className="text-sm text-muted">
          That purchase is no longer open. Select a different purchase to record another payment.
        </p>
      )}
      <ul className="group-list text-sm">
        {owed.map((o) => (
          <li key={o.purchase_id} className="flex min-h-14 items-center gap-1 py-1 pl-1 pr-4">
            <label className="flex size-11 shrink-0 items-center justify-center">
              <input
                type="checkbox"
                checked={picked.has(o.purchase_id)}
                onChange={() => toggle(o.purchase_id)}
                aria-label={`Include ${o.memo}`}
                className="size-4 cursor-pointer accent-[var(--accent)]"
              />
            </label>
            <span className="min-w-0 flex-1">
              <span className="block break-words px-1 font-medium">{o.memo}</span>
              <span className="block px-1 text-xs text-muted">
                {o.date && fmtDate(o.date)} · {ambiguous ? "Check offsets" : o.status} ·{" "}
                <Link
                  href={`/t/${o.purchase_id}`}
                  className="relative whitespace-nowrap underline after:absolute after:-inset-x-2 after:-inset-y-3.5 decoration-[var(--text-3)] underline-offset-2 hover:text-foreground"
                >
                  Open purchase
                </Link>
              </span>
            </span>
            <span className="w-20 shrink-0 text-right tabular-nums">{fmt(o.left_cents)}</span>
          </li>
        ))}
      </ul>

      <Form action={recordPayment} className="flex flex-col gap-3">
        <input type="hidden" name="person_id" value={personId} />
        <input type="hidden" name="balance" value={balance} />
        <input type="hidden" name="source" value={source} />
        <input
          type="hidden"
          name="transaction_id"
          value={source === "bank" ? (payment?.id ?? "") : ""}
        />
        {[...picked].map((id) => (
          <input key={id} type="hidden" name="purchase" value={id} />
        ))}

        <p className="text-sm tabular-nums" aria-live="polite">
          {!picked.size
            ? "Choose purchases to match"
            : cents > limit
              ? "Maximum " + fmt(limit)
              : cents > 0
                ? fmt(cents) + " selected · " + fmt(balance - cents) + " would remain"
                : "Enter a positive amount"}
        </p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Paid with">
          {(
            [
              ["bank", "Bank payment"],
              ["cash", "Cash or unsynced account"],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              type="button"
              aria-pressed={source === v}
              onClick={() => setSource(v)}
              className="ui-button"
            >
              {l}
            </button>
          ))}
        </div>

        <details open={source === "forgive" || undefined}>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm text-muted">
            More options
          </summary>
          <button
            type="button"
            aria-pressed={source === "forgive"}
            onClick={() => setSource("forgive")}
            className="ui-button"
          >
            Forgive
          </button>
        </details>
        {source === "bank" && (
          <div className="flex flex-col gap-2">
            <input
              type="search"
              value={q}
              onChange={(e) => search(e.target.value)}
              placeholder="Search by merchant, amount or date"
              aria-label="Search payments"
              className="input"
            />
            <ul
              className="max-h-60 overflow-y-auto overscroll-contain group-list text-sm"
              aria-busy={searching}
            >
              {!shown.length && (
                <li className="px-3 py-3 text-muted">
                  {q
                    ? searching
                      ? "Searching…"
                      : failed
                        ? "Search failed; try again"
                        : "No unused incoming payments match"
                    : "No likely payments; search above"}
                </li>
              )}
              {shown.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    aria-pressed={payment?.id === t.id}
                    onClick={() => {
                      setPayment(t);
                      if (cents === total(picked) && cents > t.remaining_cents)
                        setAmount((t.remaining_cents / 100).toFixed(2));
                    }}
                    className={`flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left hover:bg-card-hover ${payment?.id === t.id ? "bg-card-hover" : ""}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{t.memo}</span>
                      <span className="text-xs text-muted">
                        {fmtDate(t.date)}
                        {t.remaining_cents < t.amount_cents && ` · ${fmt(t.remaining_cents)} left`}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">{fmt(t.amount_cents)}</span>
                    <span
                      aria-hidden="true"
                      className={`w-4 shrink-0 text-accent ${payment?.id === t.id ? "" : "invisible"}`}
                    >
                      ✓
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid grid-cols-[8rem_1fr] gap-2">
          <label className="label">
            Amount
            <input
              name="amount"
              required
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="input tabular-nums"
            />
          </label>
          <label className="label">
            Note
            <input name="memo" placeholder="Optional" maxLength={200} className="input" />
          </label>
        </div>
        {short && (
          <p className="text-sm ui-attention">
            That payment has only {fmt(payment!.remaining_cents)} left.
          </p>
        )}
        <button
          className="btn btn-primary w-full"
          disabled={
            !picked.size ||
            cents > limit ||
            cents <= 0 ||
            (source === "bank" && !payment) ||
            !!short
          }
        >
          {source === "forgive" ? "Forgive" : "Record payment"}
          {cents > 0 ? ` (${fmt(cents)})` : ""}
        </button>
      </Form>
    </>
  );
}

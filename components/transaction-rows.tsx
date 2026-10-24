"use client";
import Link from "next/link";
import { transactionIcon, transactionTint } from "@/lib/icon-map";
import { IconTile } from "./ui";
import { merchantDisplay } from "@/lib/merchant-display";
import { transactionDaySpending } from "@/lib/transaction-display";
import {
  startTransition as later,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { toggleTransactionSelection } from "@/lib/transaction-selection";
import type { CategoryAllocation } from "@/lib/category-splits";
import type { BulkTransactionInput } from "@/lib/bulk-transactions";
import { fmt, fmtDate, today } from "@/lib/money";
import type { LinkSuggestion } from "@/lib/link-suggest";
import { Accordion } from "@/components/accordion";
import { InlineField } from "@/components/inline-field";
import { CategoryInput } from "@/components/category-input";
import { bulkTransactionAction, linkPurchase } from "@/app/actions";

export type LedgerRow = {
  source_category?: string | null;
  shared_total_cents?: number;
  shared_others_cents?: number;
  href?: string;
  entry_id?: string;
  entry_kind?: string;
  allocation_id?: string | null;
  allocation_description?: string | null;
  full_amount_cents?: number;
  id: string;
  date: string;
  memo: string;
  note: string | null;
  amount_cents: number;
  category: string | null;
  description?: string | null;
  spending_type?: string;
  refund_of?: string | null;
  refund_kind?: string | null;
  tags?: string[] | null;
  pending?: boolean;
  stale?: boolean;
  accounts: { name: string } | null;
};
type MoneyBack = {
  id: string;
  refund_of: string | null;
  memo: string;
  amount_cents: number;
  refund_kind: string | null;
};
const KIND: Record<string, string> = {
  reimbursement: "Reimbursement",
  refund: "Refund",
  credit: "Credit",
};

// Small muted tag for money in: what kind of money it is (money in is green unless it is a transfer; spending stays off-white).
function tag(t: LedgerRow) {
  if (t.amount_cents <= 0) return null;
  if (t.spending_type === "transfer") return "Transfer";
  if (t.refund_of) return KIND[t.refund_kind ?? "refund"];
  return t.spending_type === "income" ? "Income" : null;
}

// Dense ledger: date groups with the day's net, one hairline row per transaction (merchant, category, account, amount).
// A row opens in place to edit its category and note and see its bank text and linked money.
// netDays: day headers show the day's net (Spending drill-down) instead of the day's spending (the ledger).
// batch: draw the first ~batch rows (whole days) at once and the rest as they scroll near, so a long list opens fast; selection
// ("Select all") and day totals still cover every row.
export function TransactionRows({
  rows,
  moneyBack = [],
  paysBack = {},
  parentCategory = {},
  accountColors = {},
  allocations = {},
  links = {},
  selectable = false,
  hideAccount = false,
  batch,
  netDays = false,
}: {
  rows: LedgerRow[];
  allocations?: Record<string, CategoryAllocation[]>;
  links?: Record<string, LinkSuggestion>;
  moneyBack?: MoneyBack[];
  paysBack?: Record<string, string>;
  parentCategory?: Record<string, string | null>;
  accountColors?: Record<string, string>;
  selectable?: boolean;
  hideAccount?: boolean;
  batch?: number;
  netDays?: boolean;
}) {
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [panel, setPanel] = useState<"category" | "tags" | "delete" | null>(null);
  const [error, setError] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const busy = useRef(false);
  const anchor = useRef<string | undefined>(undefined);
  const ids = [
    ...new Set(
      rows
        .filter(
          (t) =>
            t.entry_kind !== "cash_repayment" &&
            t.entry_kind !== "bank_repayment" &&
            t.entry_kind !== "wallet_use",
        )
        .map((t) => t.id),
    ),
  ];
  const chosen = ids.filter((id) => selection.has(id));
  const count = chosen.length;
  const slices = [
    ...new Map(
      rows
        .filter((t) => t.allocation_id && selection.has(t.id))
        .map((t) => [t.id, t.full_amount_cents ?? t.amount_cents]),
    ).values(),
  ];
  function clear() {
    setSelection(new Set());
    setSelecting(false);
    anchor.current = undefined;
    setPanel(null);
    setError("");
  }
  function select(id: string, range = false) {
    if (busy.current) return;
    const from = anchor.current;
    setSelection((current) => toggleTransactionSelection(current, ids, id, from, range));
    anchor.current = id;
    setError("");
  }
  useEffect(() => {
    if (!count && !selecting) return;
    // handled here first, so Escape inside a sheet clears the selection before it closes the sheet
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !busy.current) {
        e.preventDefault();
        setSelection(new Set());
        setSelecting(false);
        anchor.current = undefined;
        setPanel(null);
        setError("");
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [count, selecting]);
  function link(id: string, s: LinkSuggestion) {
    if (busy.current) return;
    busy.current = true;
    start(async () => {
      const fd = new FormData();
      fd.set("id", id);
      fd.set("purchase", s.purchase_id);
      fd.set("kind", s.kind);
      const r = await linkPurchase(fd);
      busy.current = false;
      setMessage(r && "error" in r && r.error ? r.error : `Linked to ${s.memo}`);
    });
  }
  useEffect(() => {
    if (message) {
      const timer = setTimeout(() => setMessage(""), 6000);
      return () => clearTimeout(timer);
    }
  }, [message]);
  function apply(action: BulkTransactionInput["action"], fd?: FormData) {
    if (busy.current || !count) return;
    if (
      action === "category" &&
      rows.some((t) => selection.has(t.id) && (t.allocation_id || allocations[t.id]?.length))
    ) {
      setError(
        "A selected transaction has category splits. Edit or remove its splits in transaction details first.",
      );
      return;
    }
    if (
      action === "category" &&
      rows.some((t) => selection.has(t.id) && t.entry_id && t.refund_of)
    ) {
      setError(
        "A selected row is money back; its category comes from the purchase it pays back. Change the purchase instead.",
      );
      return;
    }
    const input: BulkTransactionInput = { ids: chosen, action };
    if (action === "category") input.category = String(fd?.get("category") ?? "");
    if (action === "tags") {
      input.tags = String(fd?.get("tags") ?? "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
      input.tag_mode = String(fd?.get("tag_mode") ?? "add") as "add" | "remove" | "replace";
    }
    if (action === "delete") input.confirm_delete = true;
    busy.current = true;
    setError("");
    start(async () => {
      try {
        const result = await bulkTransactionAction(input);
        if (result?.error) {
          setError(result.error);
          return;
        }
        setMessage(
          action === "delete"
            ? `Deleted ${count} transaction${count === 1 ? "" : "s"}. Restore from Archive.`
            : `Updated ${count} transaction${count === 1 ? "" : "s"}.`,
        );
        clear();
      } catch {
        setError("Could not save. Your selection is still here; try again.");
      } finally {
        busy.current = false;
      }
    });
  }
  const days = useMemo(() => [...Map.groupBy(rows, (r) => r.date)], [rows]);
  const [limit, setLimit] = useState({ rows, n: batch ?? Infinity });
  if (limit.rows !== rows) setLimit({ rows, n: batch ?? Infinity }); // a new list (another tab) starts from the top again
  const shownDays = useMemo(() => {
    if (limit.n >= rows.length) return days;
    let count = 0;
    return days.filter(([, items]) => {
      const take = count < limit.n;
      count += items.length;
      return take;
    });
  }, [days, limit.n, rows.length]);
  const more = useRef<HTMLDivElement>(null);
  const hasMore = shownDays.length < days.length;
  useEffect(() => {
    const el = more.current;
    if (!el || !hasMore || !batch) return;
    const io = new IntersectionObserver(
      (seen) => {
        if (seen.some((e) => e.isIntersecting))
          later(() => setLimit((l) => ({ ...l, n: l.n + batch * 2 })));
      },
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, batch, shownDays.length]);
  const now = today();
  const yesterday = new Date(Date.parse(now) - 864e5).toISOString().slice(0, 10);
  const day = (d: string) =>
    d === now
      ? "Today"
      : d === yesterday
        ? "Yesterday"
        : new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", {
            weekday: "short",
            month: "short",
            day: "numeric",
            year: d.slice(0, 4) === now.slice(0, 4) ? undefined : "numeric",
            timeZone: "UTC",
          });
  // Checkboxes: on a desktop pointer they appear on hover; on phones they appear only in Select mode, so rows don't give
  // up a column to an invisible control.
  const selectMode = !selectable ? "off" : selecting || count > 0 ? "on" : "hover";
  const checkbox = (t: LedgerRow) => (
    <label data-acc-keep="" onClick={(e) => e.stopPropagation()} className="row-select">
      <input
        type="checkbox"
        checked={selection.has(t.id)}
        disabled={pending}
        aria-label={`Select ${t.memo} on ${t.date}, ${fmt(t.amount_cents)}`}
        onChange={() => {}}
        onClick={(e) => {
          e.stopPropagation();
          select(t.id, e.shiftKey);
        }}
      />
    </label>
  );
  const money = (t: LedgerRow) =>
    t.spending_type === "transfer"
      ? fmt(t.amount_cents)
      : t.amount_cents > 0
        ? `+${fmt(t.amount_cents)}`
        : fmt(-t.amount_cents);
  const moneyIn = (t: LedgerRow) => t.amount_cents > 0 && t.spending_type !== "transfer";
  const accountLabel = (t: LedgerRow) =>
    hideAccount ? null : (
      <span className="ui-tx-account">
        {accountColors[t.accounts?.name ?? ""] && (
          <span
            aria-hidden="true"
            className="ui-card-dot"
            style={{ background: accountColors[t.accounts?.name ?? ""] }}
          />
        )}
        {t.accounts?.name || "Account"}
      </span>
    );
  return (
    <div className="ui-ledger-rows" data-select={selectMode}>
      <Accordion>
        {shownDays.map(([date, items], dayIndex) => (
          <section key={date} className="ui-transaction-day">
            <div className="ui-section-header">
              <h2 className="flex flex-1 items-center justify-between gap-2">
                <span>{day(date)}</span>
                {netDays ? (
                  <span>
                    {fmt(items.reduce((sum, t) => sum + (t.stale ? 0 : t.amount_cents), 0))}
                  </span>
                ) : (
                  transactionDaySpending(items) > 0 && (
                    <span>{fmt(transactionDaySpending(items))}</span>
                  )
                )}
              </h2>
              {dayIndex === 0 && selectable && (
                <div className="ui-select-toggle">
                  <button
                    type="button"
                    className="ui-quiet-action"
                    aria-pressed={selectMode === "on"}
                    disabled={pending}
                    onClick={() => {
                      if (selectMode === "on") {
                        clear();
                      } else setSelecting(true);
                    }}
                  >
                    {selectMode === "on" ? "Cancel" : "Select"}
                  </button>
                </div>
              )}
            </div>
            <ul className="ui-list ui-transactions">
              {items.map((t) => {
                const back = moneyBack.filter((m) => m.refund_of === t.id);
                const split = allocations[t.id] ?? [];
                // Spending rows for money back show the purchase's category; it is edited on the purchase, not here
                const inherited = !!t.entry_id && !!t.refund_of && !t.allocation_id;
                const ownMissing = !t.category || t.category === "Uncategorized";
                const inheritsLabel = !!t.refund_of && ownMissing && !!parentCategory[t.refund_of];
                const shownCategory = inheritsLabel ? parentCategory[t.refund_of!] : t.category;
                const uncategorized = ownMissing && !inheritsLabel;
                const icon = transactionIcon({
                  category: shownCategory,
                  merchant: t.memo,
                  spendingType: t.spending_type,
                  refundOf: t.refund_of,
                });
                const categoryField =
                  split.length || t.allocation_id || inherited ? (
                    <Link
                      href={`/t/${inherited ? t.refund_of : t.id}`}
                      className="ui-quiet-action"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {t.allocation_id || inherited
                        ? t.category
                        : `Split · ${split.length} categories`}
                    </Link>
                  ) : (
                    <InlineField
                      id={t.id}
                      field="category"
                      value={t.source_category === undefined ? t.category : t.source_category}
                      label={t.memo}
                      className="text-[13px]"
                      emptyLabel={inheritsLabel ? `Same as purchase (${shownCategory})` : undefined}
                    />
                  );
                if (
                  t.entry_kind === "wallet_use" ||
                  t.entry_kind === "external_share" ||
                  t.entry_kind === "cash_repayment" ||
                  t.entry_kind === "bank_repayment"
                ) {
                  const repayment =
                    t.entry_kind === "cash_repayment" || t.entry_kind === "bank_repayment";
                  const label = repayment
                    ? t.entry_kind === "cash_repayment"
                      ? "Cash repayment"
                      : "Repayment"
                    : t.entry_kind === "wallet_use"
                      ? "Gift-card purchase"
                      : "Others’ share, tracked in IOUs";
                  return (
                    <li key={t.entry_id} className="ui-transaction">
                      <Link
                        href={
                          repayment ? `/t/${t.refund_of}` : (t.href ?? `/t/${t.refund_of ?? t.id}`)
                        }
                        className="ui-transaction-summary"
                      >
                        <IconTile
                          name={t.category ?? label}
                          kind={
                            repayment
                              ? "refund"
                              : t.entry_kind === "wallet_use"
                                ? "wallet"
                                : "people"
                          }
                          color={repayment ? "var(--tint-refund)" : undefined}
                        />
                        <span className="ui-row-copy">
                          <span className="ui-row-title ui-tx-title">{t.memo}</span>
                          <span className="ui-row-subtitle ui-tx-meta">
                            <span className="ui-tx-category">
                              {label} · {t.category}
                            </span>
                          </span>
                          {t.note && <span className="ui-caption ui-truncate">{t.note}</span>}
                        </span>
                        <span className="ui-row-right">
                          <span
                            className={`ui-row-value${repayment && moneyIn(t) ? " ui-positive" : ""}`}
                          >
                            {fmt(t.amount_cents)}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                }
                const kind = t.stale
                  ? "Dropped by bank"
                  : t.pending
                    ? "Pending"
                    : t.refund_of && t.spending_type !== "transfer"
                      ? null
                      : (tag(t) ?? (t.amount_cents > 0 ? "Credit" : null));
                const suggestion = links[t.id];
                return (
                  <li
                    key={t.entry_id ?? t.id}
                    data-acc-item=""
                    className={`group/row ui-transaction${selection.has(t.id) ? " is-selected" : ""}${t.stale ? " ui-dim" : ""}`}
                  >
                    <details data-acc="" className="group">
                      <summary
                        className="ui-transaction-summary"
                        onClick={(e) => {
                          if (selectable && (e.shiftKey || selectMode === "on")) {
                            e.preventDefault();
                            select(t.id, e.shiftKey);
                          }
                        }}
                      >
                        {selectable && checkbox(t)}
                        <IconTile
                          name={shownCategory ?? "Uncategorized"}
                          kind={icon}
                          color={transactionTint(icon, shownCategory)}
                          badge={!!t.refund_of && t.spending_type !== "transfer"}
                        />
                        <span className="ui-row-copy">
                          <span className="ui-row-title ui-tx-title" title={t.memo}>
                            {merchantDisplay(t.memo)}
                          </span>
                          <span className="ui-row-subtitle ui-tx-meta">
                            <span className="ui-tx-category">
                              {inheritsLabel ? (
                                parentCategory[t.refund_of!]
                              ) : uncategorized ? (
                                <span className="ui-attention">Uncategorized</span>
                              ) : split.length ? (
                                `Split · ${split.length} categories`
                              ) : (
                                t.category
                              )}
                            </span>
                            {accountLabel(t)}
                          </span>
                          {t.refund_of && t.spending_type !== "transfer" && (
                            <span className="ui-caption ui-truncate">
                              {KIND[t.refund_kind ?? "refund"]} of{" "}
                              {paysBack[t.refund_of] ?? "a purchase"}
                            </span>
                          )}
                          {t.note && <span className="ui-caption ui-truncate">{t.note}</span>}
                          {suggestion && (
                            <span className="ui-caption ui-truncate">
                              Suggested: {suggestion.kind} of {suggestion.memo}
                            </span>
                          )}
                        </span>
                        <span className="ui-row-right">
                          <span className={`ui-row-value${moneyIn(t) ? " ui-positive" : ""}`}>
                            {money(t)}
                          </span>
                          {kind && (
                            <span
                              className={`ui-caption${t.pending || t.stale ? " ui-tx-status" : ""}`}
                            >
                              {kind}
                            </span>
                          )}
                        </span>
                      </summary>
                      <div className="acc-panel ui-tx-panel">
                        <div className="ui-actions">
                          {categoryField}
                          <InlineField id={t.id} field="note" value={t.note} label={t.memo} />
                        </div>
                        {suggestion && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              link(t.id, suggestion);
                            }}
                            aria-label={`Link this as a ${suggestion.kind} to ${suggestion.memo}, ${fmt(suggestion.amount_cents)} on ${fmtDate(suggestion.date)}`}
                            className="ui-quiet-action self-start"
                          >
                            Link as {suggestion.kind} · {suggestion.memo}{" "}
                            {fmt(suggestion.amount_cents)} · {fmtDate(suggestion.date)}
                          </button>
                        )}
                        {merchantDisplay(t.memo) !== t.memo && (
                          <p className="text-xs text-muted">Name: {t.memo}</p>
                        )}
                        {!!t.tags?.length && (
                          <p className="text-xs text-muted">Tags: {t.tags.join(" · ")}</p>
                        )}
                        {t.shared_total_cents !== undefined && (
                          <dl className="grid grid-cols-[auto_1fr] gap-x-4 text-xs text-muted">
                            <dt>Total</dt>
                            <dd className="tabular-nums">{fmt(t.shared_total_cents)}</dd>
                            <dt>Others’ share</dt>
                            <dd className="tabular-nums">{fmt(t.shared_others_cents ?? 0)}</dd>
                          </dl>
                        )}
                        {t.description && t.description !== t.memo && (
                          <p className="text-xs text-muted wrap-anywhere">
                            Statement: {t.description}
                          </p>
                        )}
                        {!!split.length && (
                          <ul className="text-xs text-muted">
                            {split.map((a, i) => (
                              <li key={i}>
                                {a.category} · {fmt(a.amount_cents)}
                                {a.description && ` · ${a.description}`}
                              </li>
                            ))}
                          </ul>
                        )}
                        {t.allocation_id && (
                          <p className="text-xs text-muted">
                            One part of a split
                            {t.allocation_description && ` · ${t.allocation_description}`}. Open the
                            transaction to see all of it.
                          </p>
                        )}
                        {back.map((m) => (
                          <p key={m.id} className="text-xs text-muted">
                            {KIND[m.refund_kind ?? "refund"]}:{" "}
                            <Link href={`/t/${m.id}`} className="text-accent">
                              {m.memo}
                            </Link>{" "}
                            {fmt(m.amount_cents)}
                          </p>
                        ))}
                        {back.length > 0 && !t.allocation_id && (
                          <p className="text-xs">
                            Personal spending{" "}
                            {fmt(-(t.amount_cents + back.reduce((s, m) => s + m.amount_cents, 0)))}{" "}
                            of {fmt(-t.amount_cents)} charged
                          </p>
                        )}
                        {t.refund_of && (
                          <p className="text-xs text-muted">
                            Pays back{" "}
                            <Link href={`/t/${t.refund_of}`} className="text-accent">
                              {paysBack[t.refund_of] ?? "a purchase"}
                            </Link>
                          </p>
                        )}
                        <Link href={`/t/${t.id}`} className="ui-text-link">
                          Open transaction
                        </Link>
                      </div>
                    </details>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </Accordion>
      {hasMore && <div ref={more} aria-hidden="true" className="h-px" />}
      {selectable && count > 0 && (
        <>
          <div aria-hidden="true" className="h-28 lg:hidden" />
          {/* Phones: fixed above the tab bar. Desktop: sticky inside the main column, so it centers on the ledger, not under the sidebar. */}
          <div
            data-acc-keep=""
            className="ledger-float fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mx-auto w-fit max-w-[calc(100vw-1.5rem)] rounded-lg material-raised rise p-2 lg:sticky lg:inset-x-auto lg:bottom-6 lg:mt-4 lg:max-w-full"
          >
            <div
              role="toolbar"
              aria-label="Transaction bulk actions"
              onKeyDown={(e) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
                const buttons = [
                  ...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
                ];
                const index = buttons.indexOf(e.target as HTMLButtonElement);
                if (index < 0) return;
                e.preventDefault();
                buttons[
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? buttons.length - 1
                      : (index + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) %
                        buttons.length
                ]?.focus();
              }}
              className="flex flex-wrap items-center justify-center gap-1 text-sm"
            >
              <span aria-live="polite" className="px-2 font-medium">
                {count} selected
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setSelection(new Set(ids));
                  setError("");
                }}
                className="min-h-10 px-2 text-xs text-muted hover:text-foreground"
              >
                Select all {ids.length}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setPanel(panel === "category" ? null : "category");
                  setError("");
                }}
                aria-expanded={panel === "category"}
                className="min-h-10 rounded-md px-2 hover:bg-card"
              >
                Category
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setPanel(panel === "tags" ? null : "tags");
                  setError("");
                }}
                aria-expanded={panel === "tags"}
                className="min-h-10 rounded-md px-2 hover:bg-card"
              >
                Tags
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setPanel(panel === "delete" ? null : "delete");
                  setError("");
                }}
                aria-expanded={panel === "delete"}
                className="min-h-10 rounded-md px-2 text-rose-400 hover:bg-card"
              >
                Delete
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={clear}
                aria-label="Clear selection"
                className="flex size-10 items-center justify-center rounded-md text-muted hover:bg-card"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="size-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="m6 6 12 12M6 18 18 6" />
                </svg>
              </button>
            </div>
            {panel === "category" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  apply("category", new FormData(e.currentTarget));
                }}
                className="mt-2 flex flex-wrap items-end gap-2 p-1"
              >
                <label className="label min-w-0 flex-1">
                  Category
                  <CategoryInput
                    key="category"
                    above
                    autoFocus
                    name="category"
                    maxLength={200}
                    placeholder="Choose category"
                  />
                </label>
                <button disabled={pending} className="btn btn-primary">
                  Apply
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    const fd = new FormData();
                    fd.set("category", "");
                    apply("category", fd);
                  }}
                  className="btn"
                >
                  Clear category
                </button>
              </form>
            )}
            {panel === "tags" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  apply("tags", new FormData(e.currentTarget));
                }}
                className="mt-2 flex flex-wrap items-end gap-2 p-1"
              >
                <label className="label">
                  Action
                  <select name="tag_mode" className="input">
                    <option value="add">Add tags</option>
                    <option value="remove">Remove tags</option>
                    <option value="replace">Replace tags</option>
                  </select>
                </label>
                <label className="label min-w-0 flex-1">
                  Tags
                  <input
                    key="tags"
                    autoFocus
                    name="tags"
                    className="input"
                    placeholder="work, travel"
                    aria-describedby="tag-hint"
                  />
                </label>
                <button disabled={pending} className="btn btn-primary">
                  Apply
                </button>
                <span id="tag-hint" className="basis-full text-xs text-muted">
                  Separate tags with commas. Replace with an empty field clears tags.
                </span>
              </form>
            )}
            {panel === "delete" && (
              <div className="mt-2 max-w-xl p-2 text-sm">
                <p>
                  Delete {count} transaction{count === 1 ? "" : "s"}? They can be restored from
                  Archive.
                </p>
                {slices.length > 0 && (
                  <p className="mt-1 text-muted">
                    {slices.length === 1
                      ? "A selected row is part of a split, so its whole bank transaction"
                      : `${slices.length} selected rows are parts of splits, so their whole bank transactions`}{" "}
                    ({fmt(slices.reduce((n, c) => n + Math.abs(c), 0))}) will be deleted, not just
                    the split.
                  </p>
                )}
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => apply("delete")}
                    className="btn text-rose-400"
                  >
                    Delete {count}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => setPanel(null)}
                    className="btn"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {pending && (
              <p role="status" className="px-2 pb-1 text-xs text-muted">
                Saving…
              </p>
            )}
            {error && (
              <p role="alert" className="max-w-xl px-2 pb-1 text-sm text-rose-400">
                {error}
              </p>
            )}
          </div>
        </>
      )}
      {message && (
        <div
          role="status"
          className="ledger-float fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mx-auto w-fit rounded-lg material-raised rise px-4 py-3 text-sm lg:sticky lg:inset-x-auto lg:bottom-6 lg:mt-4"
        >
          {message}
          {message.startsWith("Deleted") && (
            <Link href="/archive" className="ml-3 text-accent">
              Archive
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

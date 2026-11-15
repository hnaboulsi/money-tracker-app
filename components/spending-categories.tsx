"use client";
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type CSSProperties,
} from "react";
import { useSearchParams } from "next/navigation";
import { spendingComposition } from "@/lib/spending-presentation";
import { fmt } from "@/lib/money";
import {
  CREDITS_SELECTION,
  detailKey,
  inSelection,
  parseSelection,
  selectionQuery,
  selectionTotal,
  type Selection,
  type SpendingDetail,
} from "@/lib/spending-detail";
import { TransactionRows } from "@/components/transaction-rows";

export type CategoryGroup = {
  category: string;
  spent_cents: number;
  subs: { category: string; spent_cents: number }[];
};
type Props = {
  groups: CategoryGroup[];
  previous: CategoryGroup[];
  colors: Record<string, string>;
  month: string;
  account: string;
  gross: boolean;
  periodLabel: string;
  previousLabel: string;
  // a fingerprint of the period's entries: when an edit changes them, rows cached before it are refetched instead of trusted
  stamp: string;
  // rows the server already loaded because the URL named a category (a shared link, a reload, a refresh after an edit)
  initial: { key: string; detail: SpendingDetail } | null;
};
type Entry = { detail?: SpendingDetail; stale?: boolean; error?: boolean; loading?: boolean };

// The ledger only re-renders when its rows change, not when a header button is pressed.
const Rows = memo(TransactionRows);
const sameSelection = (a: Selection | null, b: Selection | null) =>
  a?.category === b?.category && a?.exact === b?.exact;

// The category list, and the drill-down it opens: a modal on desktop, a full-screen page on phones. Opening, switching
// categories and switching subcategory tabs happen in the browser (the rows for a category load once, on hover or tap),
// so the page under it never re-renders or scrolls. The URL follows along: Back closes the sheet and a link reopens it.
export function SpendingCategories({
  groups,
  previous,
  colors,
  month,
  account,
  gross,
  periodLabel,
  previousLabel,
  stamp,
  initial,
}: Props) {
  const params = useSearchParams();
  const [showAll, setShowAll] = useState(false);
  const composition = spendingComposition(groups);
  const [selection, setSelection] = useState<Selection | null>(() =>
    parseSelection(params.get("category"), params.get("exact"), params.get("credits")),
  );
  // what the sheet shows: the last selection, kept while it fades out so the content does not blank mid-close
  const [shown, setShown] = useState<Selection | null>(selection);
  const [cache, setCache] = useState<Record<string, Entry>>(() =>
    initial ? { [initial.key]: { detail: initial.detail } } : {},
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const pushed = useRef(false);
  const inflight = useRef(new Map<string, AbortController>());
  const base = useMemo(
    () => ({ month, ...(account ? { account } : {}), ...(gross ? { basis: "gross" } : {}) }),
    [month, account, gross],
  );
  const keyFor = useCallback(
    (group: string) => detailKey(month, account, gross, group),
    [month, account, gross],
  );

  // A change to the period's entries (after an edit) makes what was cached stale: keep showing it, and refetch when it is
  // next needed. Rows the server sends with a refresh (the open category, named in the URL) are fresh and replace it.
  const [seen, setSeen] = useState({ stamp, initial });
  const [landed] = useState(initial);
  if (seen.stamp !== stamp || seen.initial !== initial) {
    const changed = seen.stamp !== stamp;
    setSeen({ stamp, initial });
    setCache((c) => {
      const next: Record<string, Entry> = changed
        ? Object.fromEntries(Object.entries(c).map(([k, e]) => [k, { ...e, stale: true }]))
        : { ...c };
      if (initial) next[initial.key] = { detail: initial.detail };
      return next;
    });
    // A link elsewhere on the page named a category: open it like a tap on its row.
    const linked =
      initial && !selection
        ? parseSelection(params.get("category"), params.get("exact"), params.get("credits"))
        : null;
    if (linked) {
      setSelection(linked);
      setShown(linked);
    }
  }

  // load() reads the latest cache without being recreated on every change
  const cacheRef = useRef(cache);
  useEffect(() => {
    cacheRef.current = cache;
  }, [cache]);
  const load = useCallback(
    (group: string) => {
      const key = keyFor(group);
      const e = cacheRef.current[key];
      if (inflight.current.has(key) || (e?.detail && !e.stale)) return;
      const ctrl = new AbortController();
      inflight.current.set(key, ctrl);
      setCache((c) => ({ ...c, [key]: { ...c[key], loading: true, error: false } }));
      fetch(
        `/api/spending/detail?${new URLSearchParams({ ...base, ...(group ? { group } : { credits: "1" }) })}`,
        { signal: ctrl.signal, cache: "no-store" },
      )
        .then((r) =>
          r.ok
            ? (r.json() as Promise<SpendingDetail>)
            : Promise.reject(new Error(String(r.status))),
        )
        .then((detail) => setCache((c) => ({ ...c, [key]: { detail } })))
        .catch(() => {
          if (!ctrl.signal.aborted)
            setCache((c) => ({ ...c, [key]: { ...c[key], loading: false, error: true } }));
        })
        .finally(() => inflight.current.delete(key));
    },
    [base, keyFor],
  );
  useEffect(() => {
    const map = inflight.current;
    return () => map.forEach((c) => c.abort());
  }, []);
  // a request that started before the edit may return the old rows: drop it, and reload the open category if it needs it
  const selectedGroup = selection?.group;
  useEffect(() => {
    inflight.current.forEach((c) => c.abort());
    inflight.current.clear();
    if (selectedGroup !== undefined) load(selectedGroup);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the entries change, not when the selection does
  }, [stamp]);

  // Back and Forward open and close the sheet like any page would.
  useEffect(() => {
    const onPop = () => {
      const q = new URLSearchParams(window.location.search);
      const next = parseSelection(q.get("category"), q.get("exact"), q.get("credits"));
      pushed.current = false;
      setSelection(next);
      if (next) setShown(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const writeUrl = useCallback((next: Selection | null, mode: "push" | "replace") => {
    const q = new URLSearchParams(window.location.search);
    q.delete("category");
    q.delete("exact");
    q.delete("credits");
    if (next) for (const [k, v] of Object.entries(selectionQuery(next))) q.set(k, v);
    const url = `${window.location.pathname}${q.size ? `?${q}` : ""}`;
    if (mode === "push") window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  }, []);

  const open = useCallback(
    (next: Selection, from?: HTMLElement | null) => {
      if (from) opener.current = from;
      load(next.group);
      if (!selection) {
        pushed.current = true;
        writeUrl(next, "push");
      } else if (!sameSelection(selection, next)) writeUrl(next, "replace");
      if (!sameSelection(selection, next) && body.current) body.current.scrollTop = 0;
      setSelection(next);
      setShown(next);
    },
    [load, selection, writeUrl],
  );

  const close = useCallback(() => {
    if (!selection) return;
    setSelection(null);
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    } else writeUrl(null, "replace");
  }, [selection, writeUrl]);

  // The dialog follows the selection; the open category is loaded when it came from the URL.
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (selection && !d.open) {
      if (initial && initial !== landed) pushed.current = true;
      d.showModal();
      d.focus();
    }
    if (!selection && d.open) d.close();
    if (selection) load(selection.group);
  }, [selection, load, initial, landed]);

  const group = shown ? groups.find((g) => g.category === shown.group) : undefined;
  const entry = shown ? cache[keyFor(shown.group)] : undefined;
  const detail = entry?.detail;
  const showingCredits = shown?.group === CREDITS_SELECTION.group;
  // Filtering is cheap; rendering a long ledger is not. Deferring the rows lets the tab and the totals change on the
  // same frame as the tap, and the list follows as soon as it is ready (an older render is dropped, never queued).
  const rows = useMemo(
    () =>
      detail && shown
        ? shown.group
          ? detail.rows.filter((r) => inSelection(r.category ?? "", shown))
          : detail.rows
        : [],
    [detail, shown],
  );
  const shownRows = useDeferredValue(rows);
  const index = shown ? groups.findIndex((g) => g.category === shown.group) : -1;
  const total = showingCredits
    ? 0 - composition.credits_cents
    : shown && group
      ? (selectionTotal(group.subs, shown) ?? 0)
      : 0;
  const prevGroup = shown ? previous.find((g) => g.category === shown.group) : undefined;
  const prevTotal = showingCredits
    ? 0 - spendingComposition(previous).credits_cents
    : shown && prevGroup
      ? selectionTotal(prevGroup.subs, shown)
      : undefined;
  const spentTotal = groups.reduce((s, g) => s + Math.max(0, g.spent_cents), 0);
  const share = (c: number) => (spentTotal > 0 ? Math.round((c / spentTotal) * 100) : 0);
  const href = (s: Selection) =>
    `/spending?${new URLSearchParams({ ...base, ...selectionQuery(s) })}`;
  const step = (by: number) => {
    const g = groups[index + by];
    if (g) open({ group: g.category, category: g.category, exact: false });
  };

  function onRowClick(e: MouseEvent<HTMLAnchorElement>, s: Selection) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // new tab and the like still work
    e.preventDefault();
    open(s, e.currentTarget);
  }
  const prefetch = (g: string) => () => load(g);

  return (
    <>
      <ul className="sp-category-list">
        {(showAll ? composition.positive : composition.positive.slice(0, 6)).map((c) => {
          const s: Selection = { group: c.category, category: c.category, exact: false };
          return (
            <li
              key={c.category}
              style={{ "--category-color": colors[c.category] } as CSSProperties}
            >
              <a
                href={href(s)}
                onClick={(e) => onRowClick(e, s)}
                onPointerEnter={prefetch(c.category)}
                onFocus={prefetch(c.category)}
                onTouchStart={prefetch(c.category)}
                aria-haspopup="dialog"
                aria-current={selection?.group === c.category ? "true" : undefined}
                className="sp-category-row"
              >
                <span className="sp-category-dot" aria-hidden="true" />
                <span className="sp-category-name">
                  <span>{c.category}</span>
                  <span className="sp-category-track" aria-hidden="true">
                    <span style={{ width: `${share(c.spent_cents)}%` }} />
                  </span>
                </span>
                <span className="sp-category-value">
                  <strong>{fmt(c.spent_cents)}</strong>
                  <span>{share(c.spent_cents)}%</span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
      {composition.positive.length > 6 && (
        <button
          type="button"
          className="sp-show-all disclosure-trigger"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll ? "Show less" : "Show all"}
        </button>
      )}
      {composition.credits_cents > 0 && (
        <a
          href={href(CREDITS_SELECTION)}
          onClick={(e) => onRowClick(e, CREDITS_SELECTION)}
          onPointerEnter={prefetch(CREDITS_SELECTION.group)}
          onFocus={prefetch(CREDITS_SELECTION.group)}
          onTouchStart={prefetch(CREDITS_SELECTION.group)}
          aria-haspopup="dialog"
          aria-current={selection?.group === CREDITS_SELECTION.group ? "true" : undefined}
          className="sp-category-row sp-credits"
        >
          <span className="sp-category-dot" aria-hidden="true" />
          <span className="sp-category-name">
            <span>{CREDITS_SELECTION.category}</span>
          </span>
          <span className="sp-category-value">
            <strong>{fmt(-composition.credits_cents)}</strong>
          </span>
        </a>
      )}

      <dialog
        ref={dialog}
        tabIndex={-1}
        aria-labelledby="spending-detail-title"
        className="sheet text-foreground"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        onClose={() => {
          const o = opener.current;
          opener.current = null;
          if (o?.isConnected) o.focus({ preventScroll: true });
        }}
      >
        {shown && (
          <>
            <div className="sheet-head shrink-0 border-b border-line/60 px-4 pt-[calc(env(safe-area-inset-top)+0.25rem)] pb-3 lg:px-5 lg:pt-3">
              {/* phones: a full-screen page, so the way out is Back, top left, like any other page */}
              <button
                type="button"
                onClick={close}
                className="-ml-2 inline-flex min-h-11 items-center gap-0.5 pr-2 text-[15px] text-accent lg:hidden"
              >
                <Icon d="m15 18-6-6 6-6" />
                Spending
              </button>
              <div className="flex items-center gap-1">
                <h2
                  id="spending-detail-title"
                  className="flex min-w-0 flex-1 items-center gap-2 text-lg font-semibold leading-tight"
                >
                  {group && group.spent_cents > 0 && (
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ background: colors[group.category] }}
                    />
                  )}
                  <span className="truncate">{shown.group || CREDITS_SELECTION.category}</span>
                </h2>
                {!showingCredits && groups.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => step(-1)}
                      disabled={index <= 0}
                      aria-label={`Previous category${index > 0 ? `: ${groups[index - 1].category}` : ""}`}
                      title={index > 0 ? groups[index - 1].category : undefined}
                      className="sheet-icon"
                    >
                      <Icon d="m15 18-6-6 6-6" />
                    </button>
                    <button
                      type="button"
                      onClick={() => step(1)}
                      disabled={index < 0 || index >= groups.length - 1}
                      aria-label={`Next category${index >= 0 && index < groups.length - 1 ? `: ${groups[index + 1].category}` : ""}`}
                      title={
                        index >= 0 && index < groups.length - 1
                          ? groups[index + 1].category
                          : undefined
                      }
                      className="sheet-icon"
                    >
                      <Icon d="m9 18 6-6-6-6" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={close}
                  aria-label="Close"
                  className="sheet-icon hidden lg:flex"
                >
                  <Icon d="m6 6 12 12M6 18 18 6" />
                </button>
              </div>
              <p className="text-sm text-muted tabular-nums">
                <span className="font-medium text-foreground">{fmt(total)}</span> in {periodLabel}
                {prevTotal !== undefined && (
                  <span className="whitespace-nowrap">
                    {" "}
                    · {fmt(prevTotal)} in {previousLabel}
                  </span>
                )}
              </p>
              {group && group.subs.length > 1 && (
                <div className="-mx-4 mt-3 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden">
                  {/* phones scroll the tabs sideways; desktop wraps them, since a mouse cannot easily scroll sideways */}
                  <div
                    role="group"
                    aria-label={`${group.category} subcategories`}
                    className="seg lg:flex-wrap"
                  >
                    <button
                      type="button"
                      aria-pressed={shown.category === group.category && !shown.exact}
                      onClick={() =>
                        open({ group: group.category, category: group.category, exact: false })
                      }
                    >
                      All · {fmt(group.spent_cents)}
                    </button>
                    {group.subs.map((s) => {
                      const general = s.category === group.category;
                      const pressed =
                        shown.category === s.category && (general ? shown.exact : true);
                      return (
                        <button
                          key={s.category}
                          type="button"
                          aria-pressed={pressed}
                          onClick={() =>
                            open({ group: group.category, category: s.category, exact: general })
                          }
                        >
                          {general ? "General" : s.category.slice(group.category.length + 1)} ·{" "}
                          {fmt(s.spent_cents)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div
              ref={body}
              className="sheet-body min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-[calc(1rem+env(safe-area-inset-bottom))] lg:px-3 lg:pb-4"
            >
              {detail ? (
                shownRows.length ? (
                  <Rows
                    key={shown.group}
                    batch={60}
                    netDays
                    rows={shownRows}
                    moneyBack={detail.moneyBack}
                    paysBack={detail.paysBack}
                    accountColors={detail.accountColors}
                    allocations={detail.allocations}
                    selectable
                    hideAccount={!!account}
                  />
                ) : (
                  <p className="empty">No transactions here in {periodLabel}.</p>
                )
              ) : entry?.error ? (
                <div role="alert" className="empty flex flex-col items-center gap-3">
                  Couldn’t load these transactions.
                  <button type="button" className="btn" onClick={() => load(shown.group)}>
                    Try again
                  </button>
                </div>
              ) : (
                <div
                  role="status"
                  aria-label="Loading transactions"
                  className="skeleton mt-3 flex flex-col gap-3 px-2"
                >
                  {Array.from({ length: 6 }, (_, i) => (
                    <div key={i} className="flex items-center justify-between gap-4">
                      <span
                        className="h-4 rounded bg-card-2"
                        style={{ width: `${40 + ((i * 13) % 35)}%` }}
                      />
                      <span className="h-4 w-16 rounded bg-card-2" />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}

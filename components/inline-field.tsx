"use client";
import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { CategoryInput, categoryOptions } from "@/components/category-input";
import { quickEdit } from "@/app/actions";

// A transaction's note or category inside its row: plain muted text; click to edit in place
// (it saves about a second after you stop typing, and on Enter or leaving the field; Escape cancels). Used by every transaction list through TransactionRows.
// An empty note shows "Add note" only while the row is open (parent <details> has class "group"), so rows never reserve an empty line.
// emptyLabel: what an empty category reads as (a linked refund with no category of its own follows its purchase).
export function InlineField({
  id,
  field,
  value,
  label,
  className = "",
  emptyLabel = "Uncategorized",
}: {
  id: string;
  field: "note" | "category";
  value: string | null;
  label: string;
  className?: string;
  emptyLabel?: string;
}) {
  const isNote = field === "note";
  // After a save, show the new text until the server sends a different value back.
  const [local, setLocal] = useState<{ base: string | null; value: string }>();
  const saved = local && local.base === value ? local.value : (value ?? "");
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const acknowledged = useRef<string | null>(null);
  const cancelled = useRef(false);
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Enter or leaving the field while a typing-pause save is still running: run it again when that save ends, so the
  // field still closes (and saves any newer text) instead of being ignored and left open.
  const queued = useRef<{ close: boolean; text: string } | null>(null);
  useEffect(() => () => clearTimeout(typing.current), []);
  // close: also leave edit mode (Enter, blur); a typing pause saves but keeps the field open
  async function commit(close = true, text = draft) {
    clearTimeout(typing.current);
    if (text === null || cancelled.current) return;
    if (busy.current) {
      queued.current = { close: close || !!queued.current?.close, text };
      return;
    }
    const next = text.trim();
    if (next === (acknowledged.current ?? saved)) return close ? setDraft(null) : undefined;
    busy.current = true;
    const fd = new FormData();
    fd.set("id", id);
    fd.set(field, next);
    fd.set("_before", JSON.stringify({ id, [field]: acknowledged.current ?? saved }));
    try {
      const r = await quickEdit(fd);
      if (r?.error) return setError(r.error);
      acknowledged.current = next;
      setLocal({ base: value, value: next });
      if (close) setDraft(null);
      setError("");
    } catch {
      setError("Could not save; your text is still here.");
    } finally {
      busy.current = false;
      const q = queued.current;
      queued.current = null;
      if (q) commit(q.close, q.text);
    }
  }
  function cancel() {
    clearTimeout(typing.current);
    queued.current = null;
    cancelled.current = true;
    setDraft(null);
    setError("");
  }
  if (draft !== null) {
    const inputProps = {
      autoFocus: true,
      value: draft,
      maxLength: isNote ? 300 : 200,
      "aria-label": `${isNote ? "Note" : "Category"} for ${label}`,
      placeholder: isNote ? "Note" : "Category",
      className:
        "block w-full rounded bg-card-2 px-2 py-1 text-xs outline-none ring-1 ring-line focus:ring-accent",
      // a note saves after a pause in typing; a category saves when you pick one, press Enter or leave, never half-typed
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        const v = e.target.value;
        cancelled.current = false;
        setDraft(v);
        clearTimeout(typing.current);
        if (isNote) typing.current = setTimeout(() => commit(false, v), 900);
      },
      // a category saves on leaving only when it names one you already have (in its saved spelling); a new name needs Enter,
      // so half-typed text never becomes a category
      onBlur: () => {
        if (isNote) return commit();
        const hit = categoryOptions().find(
          (o) => o.toLowerCase() === (draft ?? "").trim().toLowerCase(),
        );
        return hit ? commit(true, hit) : cancel();
      },
      onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      },
    };
    return (
      <span className="mt-1 block" onClick={(e) => e.preventDefault()}>
        {isNote ? (
          <input {...inputProps} />
        ) : (
          <CategoryInput
            {...inputProps}
            onPick={(v) => {
              cancelled.current = false;
              setDraft(v);
              commit(true, v);
            }}
          />
        )}
        {error && (
          <span role="alert" className="block text-xs text-rose-400">
            {error}
          </span>
        )}
      </span>
    );
  }
  const empty = !saved;
  return (
    <button
      type="button"
      aria-label={`${empty ? "Set" : "Edit"} ${field} for ${label}`}
      title={isNote ? undefined : saved || undefined}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        cancelled.current = false;
        acknowledged.current = saved;
        setDraft(saved);
      }}
      className={`ui-inline-edit max-w-full truncate text-left hover:text-foreground pointer-coarse:py-1.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${isNote && empty ? "hidden text-xs text-muted/80 group-open:block" : isNote ? "block text-xs text-muted" : "text-muted"} ${className}`}
    >
      {(isNote ? saved : saved.split(":").at(-1)) || (isNote ? "Add note" : emptyLabel)}
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        className="ml-1 inline-block size-3"
      >
        <path d="m15 5 4 4M4 20l4-.8L19 8a2.8 2.8 0 0 0-4-4L4.8 15.2 4 20Z" />
      </svg>
    </button>
  );
}

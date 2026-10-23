"use client";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { Result } from "./form";

// What the server rendered into the form (defaultValue/defaultChecked), as opposed to what has been typed since.
const defaultsOf = (f: HTMLFormElement) =>
  JSON.stringify(
    [...f.elements]
      .filter(
        (el) =>
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement,
      )
      .map((el) =>
        el instanceof HTMLInputElement
          ? el.type === "checkbox" || el.type === "radio"
            ? el.defaultChecked
            : el.defaultValue
          : el instanceof HTMLTextAreaElement
            ? el.defaultValue
            : el instanceof HTMLSelectElement
              ? [...el.options].map((o) => o.defaultSelected)
              : null,
      ),
  );
const snapshot = (f: HTMLFormElement) =>
  JSON.stringify([...new FormData(f)].filter(([k, v]) => k !== "_before" && typeof v === "string"));

export const EditPanelSaves = createContext<Set<() => Promise<boolean>> | null>(null);

// Saves when focus leaves the editor, on Enter, and about a second after you stop typing, so there is no need to tap
// somewhere else. Fields stay editable while saving: locking a focused field closes the phone keyboard and jumps the page.
export function AutoForm({
  action,
  className,
  children,
  manual = false,
  feedback = "below",
}: {
  action: (fd: FormData) => Promise<Result>;
  className?: string;
  children: ReactNode;
  manual?: boolean;
  feedback?: "below" | "inline";
}) {
  const ref = useRef<HTMLFormElement>(null);
  const saved = useRef("");
  const busy = useRef(false);
  const inflight = useRef<Promise<boolean> | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  const [pending, start] = useTransition();
  useEffect(() => {
    if (feedback !== "inline" || !status?.ok) return;
    const timer = setTimeout(
      () => setStatus((current) => (current?.ok ? undefined : current)),
      2200,
    );
    return () => clearTimeout(timer);
  }, [feedback, status]);
  const defaults = useRef("");
  const record = useRef<FormDataEntryValue | null>(null);
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = useRef<(f: HTMLFormElement, quiet?: boolean) => Promise<boolean>>(async () => true);
  useEffect(() => {
    flush.current = (f, quiet = true) => save(null, quiet, f);
  });
  const panel = useContext(EditPanelSaves);
  useEffect(() => {
    if (!panel) return;
    const done = () => (ref.current ? flush.current(ref.current, false) : Promise.resolve(true));
    panel.add(done);
    return () => {
      panel.delete(done);
    };
  }, [panel]);
  useEffect(() => {
    const f = ref.current;
    if (!f || manual) return;
    let replay: HTMLAnchorElement | null = null;
    const dirty = () => busy.current || snapshot(f) !== saved.current;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      const a = (e.target as Element).closest?.<HTMLAnchorElement>("a[href]");
      if (
        !a ||
        a === replay ||
        (a.target && a.target !== "_self") ||
        a.hasAttribute("download") ||
        !dirty()
      )
        return;
      const url = new URL(a.href, location.href);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        (url.pathname === location.pathname && url.search === location.search && url.hash)
      )
        return;
      // Keep the editor and its error visible until the final draft is acknowledged.
      e.preventDefault();
      e.stopImmediatePropagation();
      void flush.current(f, false).then((ok) => {
        if (ok && a.isConnected) {
          replay = a;
          a.click();
          replay = null;
        }
      });
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!dirty()) return;
      void flush.current(f);
      // Server Actions cannot guarantee delivery during document teardown. Keep reload/close guarded until saved.
      e.preventDefault();
      e.returnValue = "";
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onUnload);
      clearTimeout(typing.current);
      void flush.current(f);
    };
  }, [manual]);
  useEffect(() => {
    if (ref.current) saved.current = snapshot(ref.current);
  }, []);
  // The same editor is reused when you move to another record (rename another account, open another row): typed text and
  // "Saved" would stay behind, and the hidden id would already point at the new record. When the server-provided defaults
  // change and you are not typing or saving, drop the old edits and status and start from the new record's values.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs every render on purpose; it only acts when the defaults changed
  useEffect(() => {
    const f = ref.current;
    if (!f) return;
    const next = defaultsOf(f);
    const changed = defaults.current !== "" && defaults.current !== next;
    const id = new FormData(f).get("id");
    const switched = record.current !== id;
    record.current = id;
    defaults.current = next;
    if (
      !changed ||
      (!switched &&
        (busy.current || f.contains(document.activeElement) || snapshot(f) !== saved.current))
    )
      return;
    f.reset();
    const now = snapshot(f);
    if (now !== saved.current) setStatus(undefined);
    saved.current = now;
  });
  async function save(
    submitter?: HTMLElement | null,
    quiet = false,
    f = ref.current,
  ): Promise<boolean> {
    clearTimeout(typing.current);
    if (!f) return false;
    // Save the latest edit after the current request, including blur and row-close submissions.
    if (inflight.current) {
      if (!(await inflight.current)) return false;
      if (new FormData(f).get("id") !== record.current) return false;
      return save(null, quiet, f);
    }
    if (quiet ? !f.checkValidity() : !f.reportValidity()) return false;
    const now = snapshot(f);
    const data = new FormData(f, submitter);
    data.set("_before", JSON.stringify(Object.fromEntries(JSON.parse(saved.current))));
    if (now === saved.current) return true;
    busy.current = true;
    let finish!: (ok: boolean) => void;
    const completion = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    inflight.current = completion;
    start(async () => {
      let ok = false;
      try {
        const r = await action(data);
        if (new FormData(f).get("id") !== data.get("id") || record.current !== data.get("id"))
          return;
        if (r?.error) {
          if (ref.current === f) setStatus({ ok: false, text: r.error });
          return;
        }
        if (r?.saved) {
          const submitted = Object.fromEntries(data);
          const current = Object.fromEntries(new FormData(f));
          for (const el of f.elements) {
            if (
              !(
                el instanceof HTMLInputElement ||
                el instanceof HTMLTextAreaElement ||
                el instanceof HTMLSelectElement
              ) ||
              !el.name
            )
              continue;
            if (current[el.name] !== submitted[el.name]) continue;
            if (el instanceof HTMLInputElement && el.type === "checkbox")
              el.checked = r.saved[el.name] === el.value;
            else if (el.name in r.saved) el.value = r.saved[el.name];
          }
        }
        saved.current = r?.saved ? JSON.stringify(Object.entries(r.saved)) : now;
        ok = true;
        if (ref.current === f) setStatus({ ok: true, text: "Saved" });
      } catch {
        if (ref.current === f && new FormData(f).get("id") === data.get("id"))
          setStatus({ ok: false, text: "Could not save. Your edits are still here; try again." });
      } finally {
        busy.current = false;
        inflight.current = null;
        finish(ok);
      }
    });
    const ok = await completion;
    if (
      !manual &&
      ok &&
      new FormData(f).get("id") === record.current &&
      snapshot(f) !== saved.current
    )
      return save(null, quiet, f);
    return ok;
  }
  // Escape puts back a text field's last saved value; pressed again, it does what it does elsewhere (closes the row).
  function undoTyping(e: KeyboardEvent<HTMLFormElement>) {
    const el = e.target;
    if (
      manual ||
      e.key !== "Escape" ||
      e.defaultPrevented ||
      !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
    )
      return;
    if (el.getAttribute("role") === "combobox" || ["checkbox", "radio"].includes(el.type)) return;
    const before = (JSON.parse(saved.current) as [string, string][]).find(
      ([name]) => name === el.name,
    )?.[1];
    if (before === undefined || before === el.value) return;
    e.preventDefault();
    clearTimeout(typing.current);
    el.value = before;
  }
  return (
    <form
      ref={ref}
      onKeyDown={undoTyping}
      data-autosave={manual ? undefined : ""}
      className={className}
      action={action as (fd: FormData) => Promise<void>}
      onSubmit={(e) => {
        e.preventDefault();
        save((e.nativeEvent as SubmitEvent).submitter);
      }}
      onBlur={(e) => {
        if (!manual && !e.currentTarget.contains(e.relatedTarget)) save();
      }}
      onInput={(e) => {
        if (manual) return;
        const t = e.target;
        if (
          t instanceof HTMLTextAreaElement ||
          (t instanceof HTMLInputElement &&
            !["checkbox", "radio", "date", "hidden"].includes(t.type))
        ) {
          clearTimeout(typing.current);
          typing.current = setTimeout(() => save(null, true), 900);
        }
      }}
      onChange={(e) => {
        if (manual) return;
        const t = e.target;
        if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement)
          if (t.tagName === "SELECT" || t.type === "checkbox" || t.type === "date") save();
      }}
    >
      <button hidden type="submit">
        Save
      </button>
      {children}
      {manual && (
        <button type="submit" className="btn btn-primary" disabled={pending}>
          Save changes
        </button>
      )}
      {feedback === "inline" && (
        <span
          role="status"
          aria-live="polite"
          className="w-14 shrink-0 text-right text-xs text-muted"
        >
          {pending ? "Saving…" : status?.ok ? "Saved" : ""}
        </span>
      )}
      {(feedback === "inline" ? status && !status.ok && !pending : pending || status) && (
        <p
          role={status && !status.ok && !pending ? "alert" : "status"}
          className={`col-span-full basis-full text-xs ${status?.ok ? "text-muted" : "text-rose-400"}`}
        >
          {pending ? (
            <span className="text-muted">Saving…</span>
          ) : (
            <>
              {status?.text}
              {status && !status.ok && (
                <button type="submit" className="ml-2 underline">
                  Retry save
                </button>
              )}
            </>
          )}
        </p>
      )}
    </form>
  );
}

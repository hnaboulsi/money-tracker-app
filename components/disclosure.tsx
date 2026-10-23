"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { EditPanelSaves } from "./auto-form";
export function LazyDetails({
  summary,
  children,
  className = "",
  defaultOpen = false,
  id,
  accordion = false,
  name,
  summaryClassName,
}: {
  summary: ReactNode;
  children: ReactNode;
  className?: string;
  defaultOpen?: boolean;
  id?: string;
  accordion?: boolean;
  name?: string;
  summaryClassName?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      name={name}
      id={id}
      data-acc={accordion ? "" : undefined}
      className={className}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className={`ui-disclosure-summary list-none ${summaryClassName ?? ""}`}>
        {summary}
      </summary>
      {open && <div className="ui-detail">{children}</div>}
    </details>
  );
}
export function EditPanel({
  children,
  form,
  actions,
  label = "Edit",
}: {
  children?: ReactNode;
  form: ReactNode;
  actions?: ReactNode;
  label?: string;
}) {
  const [editing, setEditing] = useState(false),
    [saving, setSaving] = useState(false);
  const [saves] = useState(() => new Set<() => Promise<boolean>>());
  async function done() {
    if (!saves.size) return setEditing(false);
    setSaving(true);
    try {
      if ((await Promise.all([...saves].map((save) => save()))).every(Boolean)) setEditing(false);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className={`ui-edit-panel${editing ? " is-editing" : ""}`}>
      {editing ? (
        <>
          <EditPanelSaves.Provider value={saves}>{form}</EditPanelSaves.Provider>
          <div className="ui-record-actions">
            <button type="button" className="ui-button" disabled={saving} onClick={done}>
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          {children}
          <div className="ui-record-actions">
            <button type="button" className="ui-button" onClick={() => setEditing(true)}>
              {label}
            </button>
            {actions}
          </div>
        </>
      )}
    </div>
  );
}
export function AddPanel({
  label,
  title,
  children,
  defaultOpen = false,
  id: triggerId,
}: {
  label: string;
  title?: string;
  children: ReactNode;
  defaultOpen?: boolean;
  id?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
  }, [open]);
  const close = () => ref.current?.close();
  // The form stays until the dialog has finished leaving, so it never fades out as an empty box.
  async function closed() {
    const dialog = ref.current!;
    await Promise.allSettled(dialog.getAnimations?.().map((a) => a.finished) ?? []);
    if (!dialog.open) setOpen(false);
  }
  return (
    <>
      <button
        id={triggerId}
        type="button"
        className="ui-button"
        onClick={() => {
          if (open) ref.current?.showModal();
          setOpen(true);
        }}
      >
        {label}
      </button>
      <dialog
        ref={ref}
        className="ui-modal"
        aria-labelledby={id}
        onClose={closed}
        onClick={(e) => {
          if (e.target !== e.currentTarget) return;
          const r = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            close();
        }}
      >
        {open && (
          <>
            <div className="ui-page-header">
              <h2 id={id}>{title ?? label.replace(/^\+\s*/, "")}</h2>
              <button
                type="button"
                className="ui-button"
                aria-label={`Close ${label}`}
                onClick={close}
              >
                Close
              </button>
            </div>
            {children}
          </>
        )}
      </dialog>
    </>
  );
}
export function OverflowMenu({
  children,
  label = "More actions",
}: {
  children: ReactNode;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const openedAt = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!open || !menu.current || !button.current) return;
    document.dispatchEvent(new CustomEvent("money-overflow-open", { detail: id }));
    const popup = menu.current;
    popup.showPopover?.();
    const trigger = button.current.getBoundingClientRect(),
      box = popup.getBoundingClientRect();
    openedAt.current = {
      x: window.scrollX,
      y: window.scrollY,
      left: trigger.left,
      top: trigger.top,
    };
    const margin = 8;
    const bottomNav = [...document.querySelectorAll<HTMLElement>('nav[aria-label="Main"]')].find(
      (n) => getComputedStyle(n).position === "fixed" && n.getBoundingClientRect().height > 0,
    );
    const bottom = Math.min(
      window.innerHeight - margin,
      bottomNav ? bottomNav.getBoundingClientRect().top - margin : Infinity,
    );
    const below = bottom - trigger.bottom - margin,
      above = trigger.top - margin * 2;
    const down = below >= box.height || below >= above;
    const available = Math.max(40, down ? below : above);
    popup.style.maxHeight = `${available}px`;
    const height = Math.min(box.height, available);
    popup.style.left = `${Math.max(margin, Math.min(trigger.right - box.width < margin ? trigger.left : trigger.right - box.width, window.innerWidth - box.width - margin))}px`;
    popup.style.top = `${Math.max(margin, down ? trigger.bottom + margin : trigger.top - height - margin)}px`;
    // Grow from the button only once placed, so the scale never skews the measurements above.
    popup.style.setProperty(
      "--pop-origin",
      `${trigger.left + trigger.width / 2 - popup.offsetLeft}px ${down ? "top" : "bottom"}`,
    );
    popup.classList.add("pop");
  }, [open, id]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (e.target instanceof Node && !ref.current?.contains(e.target)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setOpen(false);
        button.current?.focus();
      }
    };
    const another = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== id) setOpen(false);
    };
    const scroll = (e: Event) => {
      if (e.target instanceof Node && menu.current?.contains(e.target)) return;
      const before = openedAt.current,
        at = button.current?.getBoundingClientRect();
      // A queued scroll event from bringing the trigger into view is not a new movement.
      if (
        before &&
        at &&
        window.scrollX === before.x &&
        window.scrollY === before.y &&
        Math.abs(at.left - before.left) < 0.5 &&
        Math.abs(at.top - before.top) < 0.5
      )
        return;
      setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", key);
    document.addEventListener("money-overflow-open", another);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", key);
      document.removeEventListener("money-overflow-open", another);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open, id]);
  return (
    <div ref={ref} className="ui-overflow">
      <button
        ref={button}
        type="button"
        className="ui-button"
        title={label}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        More <span aria-hidden="true">…</span>
      </button>
      {open && (
        <div ref={menu} id={id} popover="manual" className="ui-menu">
          {children}
        </div>
      )}
    </div>
  );
}

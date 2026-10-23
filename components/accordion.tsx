"use client";
import { useEffect, useRef, type ReactNode } from "react";

const OPEN = "details[data-acc][open]";
const forms = (d: Element) => [...d.querySelectorAll<HTMLFormElement>("form[data-autosave]")];

// Single-open list: wrap rows whose <details> carry data-acc. Opening one closes the others; Escape or a click outside
// closes it; every close saves the row's autosave forms first. An invalid form stays open instead of losing the other edits.
// Put data-acc-item on a wrapper that should count as "inside" a row (e.g. its checkbox); data-acc-keep elements never close it.
export function Accordion({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current!;
    const blocked = () => {
      const bad = [...root.querySelectorAll(OPEN)].flatMap(forms).find((f) => !f.checkValidity());
      bad?.reportValidity();
      return !!bad;
    };
    const closeAll = () =>
      root.querySelectorAll<HTMLDetailsElement>(OPEN).forEach((d) => {
        d.open = false;
      });
    const onToggle = (e: Event) => {
      const d = e.target as HTMLDetailsElement;
      if (!d.matches?.("details[data-acc]")) return;
      if (!d.open) forms(d).forEach((f) => f.requestSubmit());
      else
        root.querySelectorAll<HTMLDetailsElement>(OPEN).forEach((o) => {
          if (o !== d) o.open = false;
        });
    };
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element;
      if (t.closest("summary")?.parentElement?.matches("details[data-acc]")) {
        if (!e.shiftKey && blocked()) e.preventDefault();
        return;
      }
      const open = root.querySelector(OPEN);
      if (
        !open ||
        t.closest("[data-acc-keep]") ||
        (open.closest("[data-acc-item]") ?? open).contains(t)
      )
        return;
      if (!blocked()) closeAll();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const open = root.querySelector(OPEN);
      if (!open || blocked()) return;
      e.preventDefault();
      closeAll();
      open.querySelector<HTMLElement>("summary")?.focus();
    };
    root.addEventListener("toggle", onToggle, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey);
    return () => {
      root.removeEventListener("toggle", onToggle, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <div ref={ref} className="contents">
      {children}
    </div>
  );
}

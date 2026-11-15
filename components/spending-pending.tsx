"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";

// A new period, basis (Net or Before refunds) or account is a server round trip. Until it lands, the control you picked shows as
// picked at once and the old numbers dim (only if loading takes longer than a blink), so a tap never looks ignored.
// It clears when the new page arrives (the URL changes with it), or after a few seconds if the load failed.
export function SpendingPending({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const state = useRef<{ clicked: Element | null; timer?: ReturnType<typeof setTimeout> }>({
    clicked: null,
  });
  const search = useSearchParams().toString();
  const clear = () => {
    const s = state.current;
    clearTimeout(s.timer);
    if (ref.current) delete ref.current.dataset.pending;
    s.clicked?.removeAttribute("data-clicked");
    s.clicked = null;
  };
  useEffect(clear, [search]);
  useEffect(() => {
    const root = ref.current!,
      s = state.current;
    const start = (link: Element | null) => {
      clear();
      root.dataset.pending = "";
      s.clicked = link;
      link?.setAttribute("data-clicked", "");
      s.timer = setTimeout(clear, 8000);
    };
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
      // category rows open the drill-down in place and need no server round trip
      if (!a || a.target || a.hasAttribute("download") || a.hasAttribute("aria-haspopup")) return;
      const url = new URL(a.href);
      if (
        url.origin === location.origin &&
        url.pathname === location.pathname &&
        url.search !== location.search
      )
        start(a);
    };
    const onChange = (e: Event) => {
      if ((e.target as Element).matches("select[data-navigates]")) start(null);
    };
    root.addEventListener("click", onClick);
    root.addEventListener("change", onChange);
    return () => {
      root.removeEventListener("click", onClick);
      root.removeEventListener("change", onChange);
      clear();
    };
  }, []);
  return (
    <div ref={ref} className="contents">
      {children}
    </div>
  );
}

"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";

// Where a tapped link is going while the server renders it, so the tab bar can show the new tab at once.
let pending: string | null = null;
// How many page placeholders (components/page-placeholder.tsx) are on screen. While one is, the page is still loading.
let placeholders = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const setPending = (href: string | null) => {
  if (pending !== href) {
    pending = href;
    notify();
  }
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const usePendingPath = () =>
  useSyncExternalStore(
    subscribe,
    () => pending,
    () => null,
  );
const useLoading = () =>
  useSyncExternalStore(
    subscribe,
    () => pending !== null || placeholders > 0,
    () => false,
  );
/** Called by a page placeholder while it is mounted, so the one progress bar keeps running until the real page replaces it. */
export function usePlaceholderPresence() {
  useEffect(() => {
    placeholders++;
    notify();
    return () => {
      placeholders--;
      notify();
    };
  }, []);
}

// Feedback for every tap. A page is rendered on the server, which can take a moment, so a tapped link starts a thin
// progress bar at the top of the screen and the tab bar moves to the new tab right away. This is the only progress bar:
// it runs from the tap, through the page placeholder, until the page itself arrives, then fades out.
// It appears only after a beat, so instant pages never flash it. Also turns on :active press styles in iPhone Safari,
// which ignores them unless the page listens for touches.
export function NavFeedback() {
  const path = usePathname();
  const query = useSearchParams().toString();
  const loading = useLoading();
  const [shown, setShown] = useState(false);
  const giveUp = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const touch = () => {};
    document.addEventListener("touchstart", touch, { passive: true });
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element).closest?.<HTMLAnchorElement>("a[href]");
      // links that open something in place (a sheet, a menu) are not page loads
      if (
        !a ||
        a.target ||
        a.hasAttribute("download") ||
        a.hasAttribute("aria-haspopup") ||
        a.closest("[data-no-progress]")
      )
        return;
      const url = new URL(a.href, location.href);
      if (
        url.origin !== location.origin ||
        (url.pathname === location.pathname && url.search === location.search)
      )
        return;
      setPending(url.pathname);
      clearTimeout(giveUp.current);
      giveUp.current = setTimeout(() => setPending(null), 15000);
    };
    window.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("touchstart", touch);
      window.removeEventListener("click", onClick);
      clearTimeout(giveUp.current);
    };
  }, []);

  // the URL has changed (the placeholder or the page itself is showing): the tab bar follows the real path again
  const seen = useRef(`${path}?${query}`);
  useEffect(() => {
    if (seen.current === `${path}?${query}`) return;
    seen.current = `${path}?${query}`;
    clearTimeout(giveUp.current);
    setPending(null);
  }, [path, query]);

  // The bar mounts after a beat of loading and fades out ("done") the moment loading ends, unmounting once faded. A load
  // that ends before the beat never shows it at all.
  useEffect(() => {
    const t = setTimeout(() => setShown(loading), loading ? 120 : 260);
    return () => clearTimeout(t);
  }, [loading]);

  if (!shown) return null;
  return <div aria-hidden="true" className={`nav-progress ${loading ? "running" : "done"}`} />;
}

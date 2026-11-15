"use client";
import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname } from "next/navigation";

// A tap that opens another page starts that page at the very top. Next.js only scrolls the new page's own section into
// view, which, coming from a scrolled list, left the page about 100px down with the tabs out of sight. Back and Forward
// are left alone so the browser can restore where you were. Changes that keep the path (filters, search, paging links
// with scroll={false}) are not page changes and are left alone too.
export function ScrollReset() {
  const path = usePathname();
  const previous = useRef(path);
  const history = useRef(false);
  useEffect(() => {
    // Capture phase: runs before Next.js's own popstate listener, which can commit the new path synchronously.
    const onPop = () => {
      history.current = true;
    };
    window.addEventListener("popstate", onPop, { capture: true });
    return () => window.removeEventListener("popstate", onPop, { capture: true });
  }, []);
  // Layout phase, after Next.js's own scroll for the new page (it runs earlier in the same commit), so the page never
  // shows at the wrong position first; once more on the next frame in case the page's content committed later.
  useLayoutEffect(() => {
    if (previous.current === path) return;
    previous.current = path;
    if (history.current) {
      history.current = false;
      return;
    }
    const top = () => window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    top();
    const frame = requestAnimationFrame(top);
    return () => cancelAnimationFrame(frame);
  }, [path]);
  return null;
}

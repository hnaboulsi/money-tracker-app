"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { usePendingPath } from "./nav-feedback";

// 24px stroke icons in the style of Lucide, drawn here so the active tab can be filled in
const icon = {
  "/": (
    <>
      <path d="M8 6h13M8 12h13M8 18h13" />
      <path d="M3 6h.01M3 12h.01M3 18h.01" />
    </>
  ),
  "/spending": (
    <>
      <rect x="4" y="12" width="3.5" height="8" rx="1" />
      <rect x="10.25" y="7" width="3.5" height="13" rx="1" />
      <rect x="16.5" y="3" width="3.5" height="17" rx="1" />
    </>
  ),
  "/points": <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z" />,
  "/cards": (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 9h18M7 15h2" />
    </>
  ),
  "/more": (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.8" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8" />
    </>
  ),
};
const tabs = [
  ["/", "Transactions"],
  ["/spending", "Spending"],
  ["/points", "Points"],
  ["/cards", "Cards"],
  ["/more", "More"],
] as const;

// Which tab owns a page: anything not under the first three belongs to More.
const ownerOf = (path: string) =>
  tabs.find(([href]) => href !== "/" && href !== "/more" && path.startsWith(href))?.[0] ??
  (path === "/" ||
  path.startsWith("/investments") ||
  path === "/net-worth" ||
  path.startsWith("/t/") ||
  path === "/add"
    ? "/"
    : "/more");
// While a tapped page loads, the tab it belongs to is already shown as selected.
function useOwner() {
  const path = usePathname();
  const pending = usePendingPath();
  return ownerOf(pending ?? path);
}

// Desktop: plain text tabs at the top of the main column; the active one is set apart by color alone.
export function TopTabs() {
  const owner = useOwner();
  return (
    <nav aria-label="Main" className="mb-5 hidden border-b border-line/60 lg:block">
      <div className="mx-auto flex max-w-(--sp-width) px-4">
        {tabs.map(([href, label]) => (
          <Link
            key={href}
            href={href}
            aria-current={owner === href ? "page" : undefined}
            className={`px-4 pb-3 text-center text-sm font-medium ${owner === href ? "text-foreground" : "text-muted hover:text-foreground"}`}
          >
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

// Phones and tablets (below 1024px): a plain bottom bar.
export function MainNav() {
  const owner = useOwner();
  return (
    <nav
      aria-label="Main"
      className="material fixed inset-x-0 bottom-0 z-20 border-t border-line/70 pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <ul className="grid grid-cols-5">
        {tabs.map(([href, label]) => (
          <li key={href}>
            <Link
              href={href}
              aria-current={owner === href ? "page" : undefined}
              className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] ${owner === href ? "text-foreground" : "text-muted"}`}
            >
              <svg
                viewBox="0 0 24 24"
                className="size-5"
                fill={owner === href && href !== "/" ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                {icon[href]}
              </svg>
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

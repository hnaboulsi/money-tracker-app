"use client";
import { accentPair, accentPreference } from "@/lib/accent";
import { balanceTotal, compactDollars } from "./account-totals";
import Link from "next/link";
import { useEffect, useId, useRef, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { ValuePoint } from "@/lib/investments";
import { useDrawerSwipe } from "./drawer-swipe";
import { AccountNav, GroupIcon, Icon, type AccountGroup } from "./account-nav";
import { SIDEBAR_PREFERENCE } from "@/lib/layout-cookies";

// The collapsed preference lives in localStorage and is mirrored to a cookie, so the server can lay the sidebar out at
// its real width on the first paint instead of the page sliding sideways when the browser's copy is read.
const subscribe = (fn: () => void) => {
  window.addEventListener("storage", fn);
  return () => window.removeEventListener("storage", fn);
};
const getCollapsed = () => {
  try {
    return localStorage.getItem(SIDEBAR_PREFERENCE) === "1";
  } catch {
    return false;
  }
};
const remember = (collapsed: boolean) => {
  document.cookie = `${SIDEBAR_PREFERENCE}=${collapsed ? 1 : 0}; path=/; max-age=31536000; samesite=lax`;
};
const width = (collapsed: boolean) => (collapsed ? "w-16 px-2" : "w-[clamp(280px,25vw,400px)]");
const ACCOUNTS_BUTTON =
  "press absolute left-4 top-[max(0.75rem,env(safe-area-inset-top))] z-20 inline-flex h-11 items-center gap-2 rounded-md bg-card px-3 text-sm transition-transform duration-100 lg:hidden";

export function AccountSidebar({
  groups,
  netWorth,
  initialCollapsed = false,
}: {
  groups: AccountGroup[];
  netWorth?: ValuePoint;
  initialCollapsed?: boolean;
}) {
  const collapsed = useSyncExternalStore(subscribe, getCollapsed, () => initialCollapsed);
  // the cookie can be missing or out of date: copy the saved choice over so the next load starts at the right width
  useEffect(() => {
    if (collapsed !== initialCollapsed) remember(collapsed);
  }, [collapsed, initialCollapsed]);
  const popup = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const { drawer, reset, handlers } = useDrawerSwipe();
  const pathname = usePathname();
  const params = useSearchParams();
  const active =
    params.get("account") ||
    params.get("group") ||
    (pathname === "/investments" ? "investment" : "all");
  const card = groups.flatMap((g) => g.accounts).find((a) => a.id === active);
  const color = accentPreference(card?.color);
  useEffect(() => {
    if (color === "auto") return;
    const root = document.documentElement;
    root.style.setProperty("--account-accent", accentPair(color));
    return () => {
      root.style.removeProperty("--account-accent");
    };
  }, [color]);
  const total =
    (balanceTotal(groups.filter((g) => !g.hidden).flatMap((g) => g.accounts)) ?? 0) / 100;
  const shownTotal = netWorth ? netWorth.value_cents / 100 : total;
  const exact = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(shownTotal);
  const close = () => drawer.current?.close();
  // showModal() focuses the first link while the drawer is still off-screen (it slides in from the left), and the browser
  // scrolls the page to reveal it, losing your place in a long list. Put the page back before anything paints.
  const openDrawer = () => {
    const x = window.scrollX,
      y = window.scrollY;
    drawer.current?.showModal();
    if (window.scrollX !== x || window.scrollY !== y)
      window.scrollTo({ left: x, top: y, behavior: "instant" });
  };
  function toggle() {
    remember(!collapsed);
    try {
      localStorage.setItem(SIDEBAR_PREFERENCE, collapsed ? "0" : "1");
      window.dispatchEvent(new Event("storage"));
    } catch {
      /* Storage can be disabled; navigation remains available. */
    }
  }
  return (
    <>
      <aside
        aria-label="Account sidebar"
        className={`money-sidebar sticky top-0 hidden h-dvh shrink-0 flex-col bg-card px-3 py-2 lg:flex ${width(collapsed)}`}
      >
        <div
          className={`mb-2 flex h-8 shrink-0 items-center ${collapsed ? "justify-center" : "justify-end px-2"}`}
        >
          <button
            onClick={toggle}
            className="flex size-9 items-center justify-center rounded-md text-muted hover:bg-card-hover hover:text-foreground"
            aria-label={collapsed ? "Expand account sidebar" : "Collapse account sidebar"}
            aria-expanded={!collapsed}
          >
            <Icon>
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
            </Icon>
          </button>
        </div>
        {collapsed ? (
          <>
            <Link
              href="/"
              aria-current={pathname === "/" && active === "all" ? "page" : undefined}
              aria-label="All transactions"
              title="All transactions"
              className={`flex h-11 items-center justify-center rounded-md ${pathname === "/" && active === "all" ? "bg-card-2 text-accent" : "text-muted hover:bg-card-hover"}`}
            >
              <Icon>
                <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
              </Icon>
            </Link>
            {groups
              .filter((g) => !g.hidden)
              .map((g) => (
                <Link
                  key={g.key}
                  href={g.key === "investment" ? "/investments" : `/?group=${g.key}`}
                  aria-current={active === g.key ? "page" : undefined}
                  aria-label={g.label}
                  title={g.label}
                  className={`mt-1 flex h-11 items-center justify-center rounded-md ${active === g.key ? "bg-card-2 text-accent" : "text-muted hover:bg-card-hover"}`}
                >
                  <GroupIcon group={g.key} />
                </Link>
              ))}
            <button
              type="button"
              popoverTarget={popup}
              aria-label="Choose account"
              title="Choose account"
              className="mt-2 flex h-11 items-center justify-center rounded-md text-muted hover:bg-card-hover"
            >
              <Icon>
                <path d="M4 6h16M4 12h16M4 18h16" />
              </Icon>
            </button>
            <div
              id={popup}
              popover="auto"
              className="pop fixed bottom-3 left-[76px] top-3 z-30 m-0 h-auto w-80 rounded-lg border-0 bg-card p-3 text-foreground shadow-xl [--pop-origin:left_center]"
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("a")) e.currentTarget.hidePopover();
              }}
            >
              <AccountNav groups={groups} netWorth={netWorth} />
            </div>
            <Link
              href="/net-worth"
              title={`Net worth ${exact}`}
              aria-label={`Net worth ${exact}`}
              className="mt-auto border-t border-line/60 pt-3 text-center text-[11px] font-medium hover:text-foreground"
            >
              {compactDollars(shownTotal)}
            </Link>
          </>
        ) : (
          <AccountNav groups={groups} netWorth={netWorth} />
        )}
      </aside>
      <button
        ref={trigger}
        type="button"
        onClick={openDrawer}
        aria-haspopup="dialog"
        className={ACCOUNTS_BUTTON}
      >
        <Icon>
          <path d="M4 6h16M4 12h16M4 18h16" />
        </Icon>
        Accounts
      </button>
      <dialog
        ref={drawer}
        aria-label="Accounts"
        {...handlers}
        onClose={() => {
          reset();
          trigger.current?.focus({ preventScroll: true });
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className="money-sidebar drawer fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(360px,calc(100vw-48px))] max-w-none bg-card p-3 text-foreground"
      >
        <div className="flex h-full min-h-0 flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
          <div className="mb-2 flex shrink-0 items-center justify-between px-2">
            <span className="font-semibold">Accounts</span>
            <button
              type="button"
              onClick={close}
              aria-label="Close accounts"
              className="flex size-11 items-center justify-center rounded-md text-muted hover:bg-card-hover"
            >
              <Icon>
                <path d="m6 6 12 12M6 18 18 6" />
              </Icon>
            </button>
          </div>
          <div
            className="min-h-0 flex-1"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("a")) close();
            }}
          >
            <AccountNav groups={groups} netWorth={netWorth} />
          </div>
        </div>
      </dialog>
    </>
  );
}

// While balances load: the sidebar at its real width with quiet rows where the accounts will be, and the phone's
// Accounts button already in its place, so neither the page nor the top bar moves when the accounts arrive.
// failed: the accounts couldn't be loaded; say so (with a way to retry) instead of showing placeholder blocks forever.
export function SidebarPlaceholder({
  collapsed,
  failed = false,
}: {
  collapsed: boolean;
  failed?: boolean;
}) {
  return (
    <>
      <aside
        aria-label="Account sidebar"
        aria-busy={!failed}
        className={`money-sidebar sticky top-0 hidden h-dvh shrink-0 flex-col bg-card px-3 py-2 lg:flex ${width(collapsed)}`}
      >
        <div
          aria-hidden="true"
          className={`mb-2 flex h-8 shrink-0 items-center text-muted ${collapsed ? "justify-center" : "justify-end px-2"}`}
        >
          <span className="flex size-9 items-center justify-center">
            <Icon>
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M9 4v16" />
            </Icon>
          </span>
        </div>
        {failed ? (
          !collapsed && (
            <p role="status" className="px-2 text-sm text-muted">
              Accounts didn’t load.{" "}
              <a href="" className="underline">
                Reload
              </a>
            </p>
          )
        ) : (
          <div aria-hidden="true" className="skeleton flex flex-col gap-1">
            {[3, 2, 2, 2, 2].map((n, g) => (
              <div key={g} className="flex flex-col">
                {Array.from({ length: collapsed ? 1 : n }, (_, i) => (
                  <span
                    key={i}
                    className={`flex h-8 items-center ${collapsed ? "justify-center" : "justify-between px-2"}`}
                  >
                    <span
                      className="block h-3 rounded bg-card-2"
                      style={{ width: collapsed ? 20 : `${36 + (((g * 3 + i) * 13) % 28)}%` }}
                    />
                    {!collapsed && <span className="block h-3 w-12 rounded bg-card-2" />}
                  </span>
                ))}
              </div>
            ))}
          </div>
        )}
      </aside>
      <span aria-hidden="true" className={ACCOUNTS_BUTTON}>
        <Icon>
          <path d="M4 6h16M4 12h16M4 18h16" />
        </Icon>
        Accounts
      </span>
    </>
  );
}

"use client";
import { createContext, useContext, useEffect, type CSSProperties, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { GROUPS } from "@/lib/accounts";
import { LEDGER_BANNER } from "@/lib/layout-cookies";
import { usePlaceholderPresence } from "./nav-feedback";

// What a page looks like while the server renders it: its real title right away and quiet blocks in the shape of its
// content, so a tap lands somewhere familiar instead of on a blank "Loading…" line. Each placeholder is built from the
// destination's own layout classes (the same column, header and list rows), so the title and content sit exactly where
// the page will put them and nothing slides when it arrives. The blocks don't shimmer (the top bar is the one thing that
// moves) and fade in only after a beat, so fast pages never flash them.

/** The column a page is laid out in: the reading-width list column (.ui-page), a wide dashboard, or Spending's own. */
export type PlaceholderLayout = "list" | "dashboard" | "spending";
type Body = "ledger" | "groups" | "points" | "investments" | "spending" | "hero" | "chart" | "rows";
/** summary: the page opens with a one-sentence summary under its title (components/ui.tsx PageHeader). */
type Spec = {
  title?: string;
  layout: PlaceholderLayout;
  body: Body;
  groups?: number[];
  actions?: number[];
  summary?: boolean;
};

export const PLACEHOLDERS: Record<string, Spec> = {
  "/": {
    title: "All transactions",
    layout: "dashboard",
    body: "ledger",
    actions: [180, 196, 92, 64],
    summary: true,
  },
  "/spending": { title: "Spending", layout: "spending", body: "spending", actions: [174, 96, 132] },
  "/points": {
    title: "Points",
    layout: "dashboard",
    body: "points",
    actions: [124],
    summary: true,
  },
  "/investments": {
    title: "Investments",
    layout: "dashboard",
    body: "investments",
    actions: [92, 116],
    summary: true,
  },
  "/more": { title: "More", layout: "list", body: "groups", groups: [3, 4, 2, 2, 2, 3] },
  "/cards": {
    title: "Cards",
    layout: "list",
    body: "groups",
    groups: [1, 2],
    actions: [100],
    summary: true,
  },
  "/wallet": { title: "Wallet", layout: "list", body: "hero", groups: [4], actions: [108] },
  "/subscriptions": {
    title: "Subscriptions",
    layout: "list",
    body: "hero",
    groups: [3],
    actions: [150],
  },
  "/trips": { title: "Trips", layout: "list", body: "groups", groups: [2], actions: [96] },
  "/benefits": {
    title: "Expected refunds & reimbursements",
    layout: "list",
    body: "groups",
    groups: [2],
  },
  "/net-worth": { title: "Net worth", layout: "list", body: "chart" },
  "/accounts": { title: "Accounts", layout: "list", body: "rows", actions: [186] },
  "/people": { title: "People", layout: "list", body: "rows" },
  "/archive": { title: "Archive", layout: "list", body: "rows" },
  "/inquiries": { title: "Credit inquiries", layout: "list", body: "rows" },
  "/credits": { title: "Credits", layout: "list", body: "rows" },
  "/add": { title: "Add transaction", layout: "list", body: "rows" },
};
/** The placeholder for a path: a known page, a trip (laid out like Trips), or any other detail page in the list column. */
export function placeholderFor(path: string): Spec {
  return (
    PLACEHOLDERS[path] ??
    (path.startsWith("/trips/")
      ? { layout: "list", body: "groups", groups: [3] }
      : path.startsWith("/t/")
        ? { layout: "list", body: "hero", groups: [4] }
        : { layout: "list", body: "rows" })
  );
}

// Whether the ledger showed its "coming up" line last time, so its placeholder holds that space
// before the line arrives. This visit's count is kept in memory; a fresh load gets the last count from a cookie, which the
// layout reads (so the server's first frame has it too). Only the count is stored.
let ledgerBanner: number | null = null;
const LedgerBannerHint = createContext(0);
export function PlaceholderHints({
  ledgerBanner: lines,
  children,
}: {
  ledgerBanner: number;
  children: ReactNode;
}) {
  return <LedgerBannerHint.Provider value={lines}>{children}</LedgerBannerHint.Provider>;
}
export function RememberLedgerBanner({ lines }: { lines: number }) {
  useEffect(() => {
    ledgerBanner = lines;
    document.cookie = `${LEDGER_BANNER}=${lines}; path=/; max-age=31536000; samesite=lax`;
  }, [lines]);
  return null;
}

const LAYOUT_CLASS: Record<PlaceholderLayout, string> = {
  list: "ui-page",
  dashboard: "ui-page ui-dashboard",
  spending: "spending-page",
};
// Text-sized blocks take the lighter fill; big areas (charts) the background's own surface, so they read as a quiet region.
const Block = ({
  w,
  h,
  style,
  className = "",
  area,
}: {
  w: string | number;
  h: string | number;
  style?: CSSProperties;
  className?: string;
  area?: boolean;
}) => (
  <span
    className={`block shrink-0 rounded-md ${area ? "bg-card" : "bg-card-2"} ${className}`}
    style={{ width: w, height: h, ...style }}
  />
);
/** A list row in the real row's classes, so its height and insets are the page's own. */
const Row = ({ i, tall }: { i: number; tall?: boolean }) => (
  <div className="ui-row ui-skeleton" style={tall ? { minHeight: 70 } : undefined}>
    <span className="ui-icon-tile" />
    <span className="ui-row-copy">
      <span style={{ width: `${44 + ((i * 17) % 28)}%` }} />
      <span style={{ width: `${22 + ((i * 11) % 18)}%` }} />
    </span>
    <span className="ui-skeleton-value" />
  </div>
);
function Groups({ counts }: { counts: number[] }) {
  return counts.map((n, g) => (
    <section key={g} className="ui-group">
      <header className="ui-section-header">
        <Block w={`${5 + ((g * 3) % 4)}rem`} h={12} />
      </header>
      <div className="ui-list">
        {Array.from({ length: n }, (_, i) => (
          <Row key={i} i={i + g * 3} />
        ))}
      </div>
    </section>
  ));
}
/** The one-sentence summary under the title. */
const Summary = () => <Block w="min(30rem, 85%)" h={16} style={{ marginTop: 12 }} />;
const Hero = ({ lines = 1 }: { lines?: number }) => (
  <section className="ui-hero">
    <Block w="5rem" h={12} style={{ margin: "4px 0" }} />
    <Block w="8rem" h={40} style={{ margin: "4px 0" }} />
    {lines > 1 && <Block w="6rem" h={12} style={{ margin: "4px 0" }} />}
  </section>
);

function Content({ spec }: { spec: Spec }): ReactNode {
  switch (spec.body) {
    case "ledger":
      return (
        <section>
          <div className="mt-3">
            <Block w={190} h={36} className="rounded-full" />
          </div>
          {[2, 3, 2].map((n, d) => (
            <section key={d} className="ui-transaction-day">
              <h2 className="ui-section-header">
                <Block w="7rem" h={12} />
                <Block w="3rem" h={12} />
              </h2>
              <div className="ui-list">
                {Array.from({ length: n }, (_, i) => (
                  <Row key={i} i={i + d * 3} tall />
                ))}
              </div>
            </section>
          ))}
        </section>
      );
    case "groups":
      return <Groups counts={spec.groups ?? [5]} />;
    case "hero":
      return (
        <>
          <Hero lines={2} />
          <Groups counts={spec.groups ?? [4]} />
        </>
      );
    case "points":
      return (
        <>
          <Groups counts={[1]} />
          <section className="flex flex-col gap-6">
            <Block w="5rem" h={20} style={{ margin: "8px 0" }} />
            <div className="ui-card">
              <Block w="100%" h={54} />
            </div>
            <Groups counts={[2]} />
          </section>
        </>
      );
    case "investments":
      return (
        <>
          <Block w={194} h={32} className="rounded-full" />
          <section className="flex flex-col">
            <Hero lines={2} />
            <Block w="100%" h={220} style={{ marginTop: 32 }} area />
          </section>
        </>
      );
    case "spending":
      return (
        <>
          <div className="sp-top-row">
            <div className="sp-card" style={{ minHeight: 388 }}>
              <Block w="7rem" h={12} />
              <Block w="9rem" h={44} style={{ marginTop: 12 }} />
              <Block w="100%" h={230} area style={{ marginTop: 32 }} />
            </div>
            <div className="sp-card" style={{ minHeight: 388 }}>
              <Block w="6rem" h={16} />
            </div>
          </div>
          <div className="sp-card" style={{ minHeight: 248 }}>
            <Block w="7rem" h={16} />
          </div>
        </>
      );
    case "chart":
      return (
        <>
          <Block w={194} h={44} />
          <Hero lines={1} />
          <Block w="100%" h={300} area />
        </>
      );
    case "rows":
      return (
        <ul className="group-list">
          {Array.from({ length: 5 }, (_, i) => (
            <li key={i} className="group-row" style={{ minHeight: 60 }}>
              <span className="flex min-w-0 flex-1 flex-col gap-2">
                <Block w={`${46 + ((i * 17) % 30)}%`} h={14} />
                <Block w={`${24 + ((i * 11) % 18)}%`} h={12} />
              </span>
              <Block w="3.75rem" h={14} />
            </li>
          ))}
        </ul>
      );
  }
}

export function PagePlaceholder() {
  usePlaceholderPresence();
  const path = usePathname();
  const params = useSearchParams();
  const spec = placeholderFor(path);
  // the ledger is titled by the account or group it's filtered to; a group's name is known, an account's isn't yet
  const group =
    path === "/"
      ? GROUPS.find(([, kinds]) => kinds.join(",") === params.get("group"))?.[0]
      : undefined;
  const title = path === "/" && params.get("account") ? undefined : (group ?? spec.title);
  const heading = title ? (
    <h1 aria-hidden="true">{title}</h1>
  ) : (
    <Block w="40%" h={34} style={{ margin: "4px 0" }} />
  );
  const actions = spec.actions && (
    <div className="ui-actions skeleton" aria-hidden="true">
      {spec.actions.map((w, i) => (
        <Block key={i} w={w} h={path === "/" || path === "/spending" ? 32 : 36} />
      ))}
    </div>
  );
  const remembered = useContext(LedgerBannerHint);
  const banner =
    path === "/" && !params.get("account") && !params.get("group")
      ? (ledgerBanner ?? remembered)
      : 0;
  return (
    <div className={LAYOUT_CLASS[spec.layout]} data-placeholder={spec.layout}>
      <p role="status" className="sr-only">
        Loading {title ?? "page"}
      </p>
      {spec.layout === "spending" ? (
        <header className="sp-header">
          {heading}
          {actions}
        </header>
      ) : (
        <header className="ui-page-header">
          <div>
            {heading}
            {spec.summary && <Summary />}
          </div>
          {actions}
        </header>
      )}
      {banner > 0 && (
        <div aria-hidden="true" className="group-list mt-3 skeleton">
          <div className="group-row">
            <Block w="45%" h={12} />
          </div>
        </div>
      )}
      <div aria-hidden="true" className="skeleton contents">
        <Content spec={spec} />
      </div>
    </div>
  );
}

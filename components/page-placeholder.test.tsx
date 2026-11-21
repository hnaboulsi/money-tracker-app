// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
const nav = vi.hoisted(() => ({ path: "/", query: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.path,
  useSearchParams: () => new URLSearchParams(nav.query),
}));
import {
  PagePlaceholder,
  PlaceholderHints,
  PLACEHOLDERS,
  placeholderFor,
  type PlaceholderLayout,
} from "./page-placeholder";
import { ledgerBannerLines } from "@/lib/layout-cookies";
const render = (p: string, query = "") => {
  nav.path = p;
  nav.query = query;
  return renderToStaticMarkup(<PagePlaceholder />);
};

it("shows the destination's real title at once in the page's own header, announced to screen readers", () => {
  const more = render("/more");
  expect(more).toMatch(/^<div class="ui-page"/);
  expect(more).toContain('<header class="ui-page-header"><div><h1 aria-hidden="true">More</h1>');
  expect(more).toContain("Loading More");
  // list rows are the real row classes, so they are the real row height
  expect(more.match(/class="ui-row ui-skeleton"/g)).toHaveLength(16);
  expect(render("/spending")).toMatch(
    /^<div class="spending-page"[^>]*><p[^>]*>Loading Spending<\/p><header class="sp-header"><h1/,
  );
  expect(render("/points")).toMatch(/^<div class="ui-page ui-dashboard"/);
});

it("titles the ledger by its group, and leaves an account's unknown name as a title-sized block", () => {
  expect(render("/")).toContain(">All transactions</h1>");
  expect(render("/", "group=checking")).toContain(">Checking</h1>");
  const account = render("/", "account=123");
  expect(account).not.toContain("<h1");
  expect(account).toContain("Loading page");
});

it("lays out detail pages in the list column, and trips like Trips", () => {
  expect(render("/t/123")).toMatch(/^<div class="ui-page"/);
  expect(render("/t/123")).not.toContain("<h1");
  expect(placeholderFor("/trips/abc").layout).toBe("list");
});

// The horizontal jump this guards against: a placeholder in a different column than its page (a full-width block where
// the page is a centered .ui-page) slides sideways when the page replaces it. Each page's own root class decides.
it("every placeholder uses the same layout column as the page it stands in for", () => {
  const layoutOf = (source: string): PlaceholderLayout | "none" =>
    /className="spending-page"/.test(source)
      ? "spending"
      : /className="ui-page ui-dashboard"/.test(source)
        ? "dashboard"
        : /className="ui-page[" ]/.test(source)
          ? "list"
          : "none";
  for (const [route, spec] of Object.entries(PLACEHOLDERS)) {
    const file = path.join(__dirname, "../app/(app)", route, "page.tsx");
    expect([route, layoutOf(fs.readFileSync(file, "utf8"))]).toEqual([route, spec.layout]);
  }
  const pages = fs
    .readdirSync(path.join(__dirname, "../app/(app)"), { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(d.parentPath, d.name, "page.tsx")));
  const redirects = (name: string) =>
    /^\s*redirect\(/m.test(
      fs.readFileSync(path.join(__dirname, "../app/(app)", name, "page.tsx"), "utf8"),
    );
  // a top-level page without its own placeholder falls back to the list column, so it must be laid out in it
  for (const d of pages)
    if (!PLACEHOLDERS[`/${d.name}`] && !redirects(d.name)) {
      expect([
        d.name,
        layoutOf(fs.readFileSync(path.join(d.parentPath, d.name, "page.tsx"), "utf8")),
      ]).toEqual([d.name, "list"]);
    }
});

// The ledger's "coming up" lines sit above its title, so the placeholder holds room for as many as were last shown.
it("holds room for the ledger's remembered coming-up line on a fresh load, and only on the unfiltered ledger", () => {
  const withHint = (p: string, query = "", lines = 2) => {
    nav.path = p;
    nav.query = query;
    return renderToStaticMarkup(
      <PlaceholderHints ledgerBanner={lines}>
        <PagePlaceholder />
      </PlaceholderHints>,
    );
  };
  expect(withHint("/").match(/class="group-row"/g)).toHaveLength(1);
  expect(withHint("/", "", 0)).not.toContain("group-row");
  expect(withHint("/", "group=checking")).not.toContain("group-row");
  expect(withHint("/", "account=123")).not.toContain("group-row");
  expect(withHint("/more")).not.toContain("group-row");
});

it("reads the remembered line count defensively", () => {
  expect([undefined, "", "abc", "-3", "2.7", "3", "99"].map(ledgerBannerLines)).toEqual([
    0, 0, 0, 0, 2, 3, 6,
  ]);
});

"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

// Top-level pages (tabs) have no back link. Every other page gets one link back to the page that lists it, in one style
// and one column, so detail pages all start at the same place.
const TOP_LEVEL = ["/", "/spending", "/points", "/cards", "/more", "/investments", "/net-worth"];
function parentOf(path: string): [href: string, label: string] | null {
  if (TOP_LEVEL.includes(path)) return null;
  if (path.startsWith("/people/")) return ["/people", "People"];
  if (path.startsWith("/trips/")) return ["/trips", "Trips"];
  if (path.startsWith("/t/") || path === "/add") return ["/", "Transactions"];
  return ["/more", "More"];
}
export function BackLink({ children }: { children: ReactNode }) {
  const parent = parentOf(usePathname());
  if (!parent) return children;
  return (
    <div className="ui-page-navigation">
      <Link href={parent[0]} className="ui-back-link">
        ← {parent[1]}
      </Link>
      {children}
    </div>
  );
}

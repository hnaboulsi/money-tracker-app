import Link from "next/link";
import type { CSSProperties } from "react";
import { fmt } from "@/lib/money";
import { merchantDisplay } from "@/lib/merchant-display";
import { spendingColor } from "@/lib/spending-presentation";
import { HeroValue } from "./ui";

type Biggest = {
  id: string;
  date: string;
  merchant: string;
  category: string;
  amount_cents: number;
};

export function SpendingHero({
  total,
  period,
  comparison,
  changes,
  account = "",
  gross = false,
  children,
}: {
  account?: string;
  gross?: boolean;
  total: number;
  period: string;
  comparison: string;
  changes: [string, number][];
  children: React.ReactNode;
}) {
  const label =
    period.length === 4
      ? period
      : new Date(period + "-15").toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  return (
    <section className="sp-hero">
      <p className="sp-secondary">Spent in {label}</p>
      <HeroValue cents={total} />
      <p className="sp-secondary">{comparison}</p>
      {children}
      {!!changes.length && (
        <section className="mt-6">
          <h2>What changed</h2>
          <ul className="sp-changes">
            {changes.slice(0, 3).map(([name, delta]) => (
              <li key={name}>
                <Link
                  prefetch={false}
                  href={{
                    pathname: "/spending",
                    query: {
                      month: period,
                      category: name,
                      ...(account && { account }),
                      ...(gross && { basis: "gross" }),
                    },
                  }}
                  aria-label={`Explore ${name} changes`}
                >
                  <span>
                    <span
                      className="sp-category-dot"
                      aria-hidden="true"
                      style={{ "--category-color": spendingColor(name) } as CSSProperties}
                    />
                    <span className="truncate">{name}</span>
                  </span>
                  <strong>
                    {delta > 0 ? "+" : "−"}
                    {fmt(Math.abs(delta))}
                  </strong>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

export function BiggestPurchases({ biggest, unit }: { biggest: Biggest[]; unit: string }) {
  return (
    <section className="sp-card sp-biggest">
      <h2>Biggest this {unit}</h2>
      {biggest.length === 0 ? (
        <p className="sp-secondary">No purchases to rank this {unit}.</p>
      ) : (
        <ul>
          {biggest.map((t) => (
            <li key={t.id}>
              <Link href={`/t/${t.id}`} className="sp-biggest-row">
                <span
                  className="sp-category-dot"
                  aria-hidden="true"
                  style={{ "--category-color": spendingColor(t.category) } as CSSProperties}
                />
                <span className="sp-biggest-copy">
                  <span>{merchantDisplay(t.merchant)}</span>
                  <span className="sp-biggest-date">
                    {new Date(`${t.date}T12:00:00Z`).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      timeZone: "UTC",
                    })}
                  </span>
                </span>
                <strong>{fmt(t.amount_cents)}</strong>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

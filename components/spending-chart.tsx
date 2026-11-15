import Link from "next/link";
import type { CSSProperties } from "react";
import { fmt } from "@/lib/money";

export function SpendingChart({
  history,
  selected,
  account,
  gross,
  median,
  currentMonth,
}: {
  history: { month: string; total_cents: number }[];
  selected: string;
  account: string;
  gross: boolean;
  median: number | null;
  currentMonth: string;
}) {
  const min = Math.min(0, ...history.map((p) => p.total_cents));
  const max = Math.max(1, ...history.map((p) => p.total_cents)) / 0.85;
  const range = max - min;
  const showMedian = median != null && median <= max && median >= min;
  // The legend repeats what the bars' own labels say, so screen readers skip it.
  return (
    <>
      <ul className="ui-legend sp-legend" aria-hidden="true">
        {history.some((p) => p.month === selected) && (
          <li>
            <span className="ui-swatch-key" />
            Selected
          </li>
        )}
        <li>
          <span
            className="ui-swatch-key"
            style={{ "--swatch": "var(--chart-bar)" } as CSSProperties}
          />
          Other months
        </li>
        {history.some((p) => p.month === currentMonth) && (
          <li>
            <span className="ui-swatch-key is-outline" />
            In progress
          </li>
        )}
        {showMedian && (
          <li>
            <span className="ui-swatch-key is-dashed" />
            Median
          </li>
        )}
      </ul>
      <div aria-label="Monthly spending chart" className="sp-month-chart">
        <ol className="sp-month-bars">
          {history.map((p) => {
            const current = p.month === currentMonth;
            const name = new Date(`${p.month}-15T12:00:00Z`).toLocaleDateString("en-US", {
              month: "short",
              timeZone: "UTC",
            });
            return (
              <li key={p.month}>
                <Link
                  href={{
                    pathname: "/spending",
                    query: {
                      month: p.month,
                      ...(account ? { account } : {}),
                      ...(gross ? { basis: "gross" } : {}),
                    },
                  }}
                  aria-label={`${name} ${p.month.slice(0, 4)}: ${fmt(p.total_cents)}${current ? ", in progress" : ""}`}
                  aria-current={p.month === selected ? "date" : undefined}
                >
                  <span
                    aria-hidden="true"
                    className={`sp-month-bar${p.month === selected ? " is-selected" : ""}${current ? " is-current" : ""}`}
                    style={{
                      height: `${(Math.abs(p.total_cents) / range) * 100}%`,
                      bottom: `${((Math.min(0, p.total_cents) - min) / range) * 100}%`,
                    }}
                  />
                  {p.month === selected && (
                    <span
                      className="sp-bar-amount"
                      style={{ bottom: `${((p.total_cents - min) / range) * 100}%` }}
                    >
                      {fmt(p.total_cents)}
                    </span>
                  )}
                  <span className="sp-month-name">
                    {name}
                    {current && <span className="sp-in-progress">in progress</span>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
        {showMedian && (
          <span
            aria-hidden="true"
            className="sp-median-line"
            style={{ bottom: `${((median - min) / range) * 100}%` }}
          />
        )}
      </div>
    </>
  );
}

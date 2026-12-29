"use client";
import { useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import { spendingScale, tickLabel } from "@/lib/chart-scale";
import { fmt } from "@/lib/money";
import type { MonthSummary } from "@/lib/spending-overview";
import { spendingColor, type SpendingDay } from "@/lib/spending-presentation";

const formatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const label = (day: SpendingDay) => formatter.format(new Date(day.date));

const readout = (day: SpendingDay) => label(day) + " " + fmt(day.value_cents);

type Entry = {
  key: string;
  date: string;
  name: string;
  category: string;
  cents: number;
  href: string;
};

export function PaceChart({
  current,
  prior,
  complete,
  entries = [],
  months = [],
  query = {},
}: {
  entries?: Entry[];
  months?: MonthSummary[];
  query?: Record<string, string>;
  current: SpendingDay[];
  prior: SpendingDay[];
  complete: boolean;
}) {
  const [cursor, setCursor] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const daily = useMemo(() => {
    const groups = new Map<string, Entry[]>();
    for (const e of entries.toSorted((a, b) => b.cents - a.cents)) {
      if (!groups.has(e.date)) groups.set(e.date, []);
      groups.get(e.date)!.push(e);
    }
    return groups;
  }, [entries]);
  const span = Math.max(current.length, prior.length) - 1;
  const last = complete ? span : current.length - 1;
  const index = Math.min(cursor ?? pinned ?? last, last);
  const now = current[Math.min(index, current.length - 1)],
    before = prior[Math.min(index, prior.length - 1)];
  const delta = now.value_cents - before.value_cents;
  const purchases = daily.get(now.date) ?? [];
  const selected = pinned !== null;
  const summary = selected ? months.find((m) => m.month === now.date.slice(0, 7)) : undefined;
  const { min, max, ticks } = spendingScale([...current, ...prior].map((d) => d.value_cents));
  const year = span > 31;
  const resting = cursor === null && pinned === null;
  const short = (day: SpendingDay) => (year ? label(day) : label(day).split(",")[0]);
  const name = (day: SpendingDay) =>
    year
      ? day.date.slice(0, 4)
      : new Date(day.date).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const axis = year
    ? ["Jan", "Apr", "Jul", "Oct", "Dec"]
    : ["1", "8", "15", "22", String(span + 1)];
  const x = (i: number) => (i * 100) / span;
  const y = (d: SpendingDay) => ((max - d.value_cents) * 100) / (max - min);
  const line = (days: SpendingDay[]) => days.map((d, i) => x(i) + "," + y(d)).join(" ");

  const table = useMemo(
    () => (
      // A table ignores the 1px height, so the box around it is what gets hidden.
      <div className="sr-only">
        <table>
          <caption>Daily cumulative spending</caption>
          <thead>
            <tr>
              <th>Selected period</th>
              <th>Previous period</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: span + 1 }, (_, i) => (
              <tr key={i}>
                <td>{current[i] && readout(current[i])}</td>
                <td>{prior[i] && readout(prior[i])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ),
    [current, prior, span],
  );
  return (
    <figure className="pace">
      <figcaption>
        <span>
          {resting ? (
            name(now)
          ) : (
            <>
              {short(now)} <b>{fmt(now.value_cents)}</b>
            </>
          )}
        </span>
        <span>
          {resting ? (
            <>
              {name(before)} <b>{fmt(prior.at(-1)!.value_cents)}</b> total
            </>
          ) : (
            <>
              {year ? name(before) : short(before)} <b>{fmt(before.value_cents)}</b>
            </>
          )}
        </span>
      </figcaption>
      {table}
      <div className="pace-grid">
        {ticks.map((t) => (
          <div key={t} style={{ bottom: ((t - min) * 100) / (max - min) + "%" }}>
            {tickLabel(t, ticks, max)}
          </div>
        ))}
        <div
          className="pace-plot"
          role="slider"
          tabIndex={0}
          aria-label="Cumulative spending by day"
          aria-valuemin={1}
          aria-valuemax={last + 1}
          aria-valuenow={index + 1}
          aria-valuetext={readout(now) + " versus " + readout(before)}
          onKeyDown={(event) => {
            const back = months.length ? monthEnd(index, -1) : index - 1,
              next = months.length ? monthEnd(index, 1) : index + 1;
            const keys: Record<string, number> = {
              ArrowLeft: back,
              ArrowDown: back,
              ArrowRight: next,
              ArrowUp: next,
              Home: months.length ? monthEnd(0) : 0,
              End: last,
              Escape: last,
            };
            if (!Object.hasOwn(keys, event.key)) return;
            event.preventDefault();
            setCursor(null);
            setPinned(event.key === "Escape" ? null : Math.max(0, Math.min(last, keys[event.key])));
          }}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            setCursor(dayAt(event));
          }}
          onPointerMove={(event) => {
            if (event.buttons || pinned === null) setCursor(dayAt(event));
          }}
          onPointerUp={(event) => {
            const day = dayAt(event);
            setPinned(months.length ? monthEnd(day) : nearestSpending(day));
            setCursor(null);
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") setCursor(null);
          }}
          onPointerCancel={() => setCursor(null)}
          onBlur={() => setCursor(null)}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline points={line(prior)} stroke="var(--text-3)" strokeDasharray="4 4" />
            <polyline points={line(current)} stroke="var(--chart-ink)" strokeWidth="2.5" />
          </svg>
          {summary && cursor === null ? (
            <i
              className="is-month"
              style={{
                left: x(monthStart(index)) + "%",
                width: x(index - monthStart(index)) + "%",
              }}
            />
          ) : (
            !resting && <i style={{ left: x(index) + "%" }} />
          )}
          <span style={{ left: x(Math.min(index, current.length - 1)) + "%", top: y(now) + "%" }} />
          {!resting && (
            <span
              className="is-prior"
              style={{ left: x(Math.min(index, prior.length - 1)) + "%", top: y(before) + "%" }}
            />
          )}
        </div>
      </div>
      <div className="pace-axis" aria-hidden="true">
        {axis.map((item, i) => (
          <span
            key={item}
            style={{ left: x(i === 4 ? span : year ? [0, 90, 181, 273][i] : i * 7) + "%" }}
          >
            {item}
          </span>
        ))}
      </div>
      {summary ? (
        <MonthDetail summary={summary} query={query} reset={reset} />
      ) : (
        selected && (
          <section aria-label="Daily spending detail" className="mt-2 border-t border-line text-sm">
            <div className="flex items-center justify-between gap-2">
              <strong>
                {label(now)} · {fmt(purchases.reduce((sum, e) => sum + e.cents, 0))}
              </strong>
              <button type="button" onClick={reset} className="min-h-11 text-accent">
                Reset
              </button>
            </div>
            <p className="text-xs text-muted">
              {delta === 0
                ? "The same as "
                : `${fmt(Math.abs(delta))} ${delta > 0 ? "more" : "less"} than `}
              {name(before)} by this day
            </p>
            {!purchases.length && <p className="mt-3 text-muted">No spending on this date.</p>}
            {purchases.map((e) => (
              <Link
                prefetch={false}
                key={e.key}
                href={e.href}
                className="flex min-h-11 items-center justify-between gap-2 py-2 hover:text-accent"
              >
                <span className="min-w-0 break-words">
                  {e.name}
                  <small className="block text-muted">{e.category}</small>
                </span>
                <span className="shrink-0 tabular-nums">{fmt(e.cents)}</span>
              </Link>
            ))}
          </section>
        )
      )}
    </figure>
  );

  function reset() {
    setPinned(null);
    setCursor(null);
  }
  function monthStart(day: number) {
    return current.findIndex((d) => d.date.startsWith(current[day].date.slice(0, 7)));
  }
  // The last day of the month `step` months from the one holding `day`, kept inside the year so far.
  function monthEnd(day: number, step = 0) {
    const months = [...new Set(current.map((d) => d.date.slice(0, 7)))];
    const month =
      months[
        Math.max(
          0,
          Math.min(months.length - 1, months.indexOf(current[day].date.slice(0, 7)) + step),
        )
      ];
    return current.findLastIndex((d) => d.date.startsWith(month));
  }
  // Days are only a few pixels wide on a phone, so a tap beside a jump picks the jump.
  function nearestSpending(day: number) {
    for (let step = 0; step <= Math.ceil(span * 0.04); step++)
      for (const near of [day + step, day - step]) if (daily.has(current[near]?.date)) return near;
    return day;
  }
  function dayAt(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.max(
      0,
      Math.min(last, Math.round(((event.clientX - rect.left) * span) / rect.width)),
    );
  }
}

function MonthDetail({
  summary,
  query,
  reset,
}: {
  summary: MonthSummary;
  query: Record<string, string>;
  reset: () => void;
}) {
  const { month, through, total, prior, categories, rest } = summary;
  const change = (cents: number) => (
    <small>{cents === 0 ? "No change" : `${cents > 0 ? "+" : "−"}${fmt(Math.abs(cents))}`}</small>
  );
  const name = new Date(`${month}-15`).toLocaleDateString("en-US", {
      month: "long",
      timeZone: "UTC",
    }),
    year = Number(month.slice(0, 4)) - 1;
  const against = through ? `${name.slice(0, 3)} 1–${through}, ${year}` : `${name} ${year}`,
    delta = total - prior;
  return (
    <section aria-label="Monthly spending detail" className="sp-month-detail">
      <header>
        <div>
          <p className="sp-secondary">Spent in {name}</p>
          <strong className="sp-month-total">{fmt(total)}</strong>
        </div>
        <button type="button" onClick={reset} className="min-h-11 text-sm text-accent">
          Reset
        </button>
      </header>
      <p className="sp-secondary">
        {delta === 0
          ? `The same as ${against}`
          : `${fmt(Math.abs(delta))} ${delta > 0 ? "more" : "less"} than ${against}`}
      </p>
      {!!categories.length && (
        <ul>
          {categories.map((c) => (
            <li key={c.name}>
              <Link
                prefetch={false}
                href={{ pathname: "/spending", query: { ...query, month, category: c.name } }}
              >
                <span
                  className="sp-category-dot"
                  aria-hidden="true"
                  style={{ "--category-color": spendingColor(c.name) } as CSSProperties}
                />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span>{fmt(c.cents)}</span>
                {change(c.delta)}
              </Link>
            </li>
          ))}
          {rest && (
            <li>
              <div>
                <span className="sp-category-dot" aria-hidden="true" />
                <span className="flex-1">Everything else</span>
                <span>{fmt(rest.cents)}</span>
                {change(rest.delta)}
              </div>
            </li>
          )}
        </ul>
      )}
      <Link
        prefetch={false}
        href={{ pathname: "/spending", query: { ...query, month } }}
        className="inline-flex min-h-11 items-center text-sm text-accent no-underline"
      >
        Open {name}
      </Link>
    </section>
  );
}

"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { valueChange as changeBetween, type ValuePoint } from "@/lib/investments";
import {
  VALUE_RANGES,
  rangePoints,
  rangeStart,
  estimatedSegment,
  type ValueRange,
} from "@/lib/value-ranges";
import { fmt, fmtDate, fmtSigned } from "@/lib/money";
import { tickLabel } from "@/lib/chart-scale";
import { HeroValue, SegmentedControl } from "./ui";
const reducedQuery = "(prefers-reduced-motion: reduce)";
const subscribeMotion = (notify: () => void) => {
  const query = window.matchMedia(reducedQuery);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const motionSnapshot = () => window.matchMedia(reducedQuery).matches;
const serverMotion = () => false;
type ChartTransfer = { id: string; date: string; amount_cents: number };
export function InvestmentChart({
  points,
  asOf,
  label,
  transfers,
  coverageFrom,
  unrecognized,
  valuesFrom = null,
}: {
  valuesFrom?: string | null;
  points: ValuePoint[];
  asOf: string;
  label: string;
  transfers: ChartTransfer[];
  coverageFrom: string | null;
  unrecognized: string[];
}) {
  const [range, setRange] = useState<ValueRange>("1M"),
    [day, setDay] = useState<number | null>(null);
  const chosen = rangePoints(points, range, asOf),
    last = chosen.at(-1),
    first = chosen[0];
  const active = chosen[day ?? chosen.length - 1] ?? last;
  const target = active?.value_cents ?? 0;
  const reduced = useSyncExternalStore(subscribeMotion, motionSnapshot, serverMotion);
  const [shown, setShown] = useState(target);
  const previous = useRef(target),
    hero = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (reduced) {
      previous.current = target;
      return;
    }
    if (!hero.current) return;
    const duration =
        parseFloat(getComputedStyle(hero.current).getPropertyValue("--sp-count-duration")) || 1,
      from = previous.current,
      start = performance.now();
    let frame = 0;
    const tick = (at: number) => {
      const p = Math.min(1, (at - start) / duration);
      previous.current = Math.round(from + (target - from) * p);
      setShown(previous.current);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, reduced]);
  if (!last || !first || !active) return null;
  const unknown = unrecognized.filter((d) => d > first.date && d <= last.date).length;
  const unavailable = !coverageFrom
    ? "transaction history is incomplete"
    : coverageFrom > first.date
      ? `transactions only go back to ${fmtDate(coverageFrom)}`
      : chosen.some((p) => p.complete === false)
        ? `not every account has a balance on ${fmtDate(first.date)}`
        : chosen.some((p) => p.estimated)
          ? "some balances are estimated"
          : unknown
            ? `${unknown} unrecognized transfer${unknown === 1 ? "" : "s"}`
            : null;
  const eligible = !unavailable;
  const cut =
    !!valuesFrom &&
    first.date === valuesFrom &&
    (range === "ALL" || rangeStart(range, asOf) < valuesFrom);
  const since = `since ${fmtDate(first.date).replace(`, ${last.date.slice(0, 4)}`, "")}`;
  const flows = transfers.filter((t) => t.date > first.date && t.date <= active.date);
  const valueChange = changeBetween(first, active),
    performanceChange = valueChange - flows.reduce((s, t) => s + t.amount_cents, 0),
    change = eligible ? performanceChange : valueChange;
  const min = Math.min(...chosen.map((p) => p.value_cents)),
    max = Math.max(min + 1, ...chosen.map((p) => p.value_cents));
  // One label per gridline (every quarter); a flat line only needs its own value.
  const unit = max - min >= 1600 ? 100 : 1,
    ticks = (max - min > 1 ? [0, 1, 2, 3, 4] : [4]).map((i) => ({
      at: i * 25,
      value: Math.round((max - ((max - min) * i) / 4) / unit) * unit,
    }));
  const start = Date.parse(first.date),
    span = Date.parse(last.date) - start || 1;
  const xy = (p: ValuePoint) => ({
    x: ((Date.parse(p.date) - start) / span) * 100,
    y: 100 - ((p.value_cents - min) / (max - min)) * 100,
  });
  const scrub = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect(),
      when = start + Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * span;
    let index = 0;
    chosen.forEach((p, i) => {
      if (Math.abs(Date.parse(p.date) - when) < Math.abs(Date.parse(chosen[index].date) - when))
        index = i;
    });
    setDay(index);
  };

  const periodChange =
    changeBetween(first, last) -
    (eligible
      ? transfers
          .filter((t) => t.date > first.date && t.date <= last.date)
          .reduce((s, t) => s + t.amount_cents, 0)
      : 0);
  return (
    <section className="ui-investment-chart">
      <div ref={hero} className="ui-hero">
        <p className="ui-secondary">
          {day == null ? label : fmtDate(active.date)}
          {active.complete === false ? " · Partial" : ""}
          {active.estimated ? " · Estimated" : ""}
        </p>
        <HeroValue cents={reduced ? target : shown} />
        <p className={change >= 0 ? "ui-positive" : "ui-negative"}>
          {fmtSigned(change)} · {eligible ? "performance" : "value change"} ·{" "}
          {day == null && !cut ? range : since}
        </p>
        {eligible && transfers.some((t) => t.date > first.date && t.date <= last.date) && (
          <p className="ui-caption">{fmtSigned(valueChange)} including transfers</p>
        )}
        {!eligible && <p className="ui-caption">Performance unavailable: {unavailable}.</p>}
        {cut && <p className="ui-caption">Daily values start {fmtDate(valuesFrom)}.</p>}
      </div>
      <div className="ui-investment-plot">
        {ticks.map((t) => (
          <span key={t.at} aria-hidden="true" className="ui-chart-tick" style={{ top: `${t.at}%` }}>
            {tickLabel(t.value, [0, unit], 0)}
          </span>
        ))}
        <svg
          role="slider"
          aria-label="Investment history"
          aria-valuemin={0}
          aria-valuemax={chosen.length - 1}
          aria-valuenow={day ?? chosen.length - 1}
          aria-valuetext={`${fmtDate(active.date)} ${fmt(active.value_cents)}`}
          tabIndex={0}
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          onPointerMove={scrub}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            scrub(e);
          }}
          onPointerLeave={() => setDay(null)}
          onPointerUp={(e) => {
            if (e.pointerType !== "mouse") setDay(null);
          }}
          onPointerCancel={() => setDay(null)}
          onBlur={() => setDay(null)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setDay(null);
              return;
            }
            if (["Home", "End", "ArrowLeft", "ArrowRight"].includes(e.key)) {
              e.preventDefault();
              setDay(
                e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? chosen.length - 1
                    : Math.max(
                        0,
                        Math.min(
                          chosen.length - 1,
                          (day ?? chosen.length - 1) + (e.key === "ArrowLeft" ? -1 : 1),
                        ),
                      ),
              );
            }
          }}
        >
          {chosen.slice(1).map((p, i) => {
            const a = xy(chosen[i]),
              b = xy(p),
              estimated = estimatedSegment(chosen[i], p);
            return (
              <line
                key={p.date}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                className={
                  estimated
                    ? "ui-estimated-line"
                    : periodChange >= 0
                      ? "ui-gain-line"
                      : "ui-loss-line"
                }
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {day != null && (
            <line
              className="sp-crosshair"
              x1={xy(active).x}
              x2={xy(active).x}
              y1="0"
              y2="100"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {day != null && (
          <span
            className="sp-scrub-dot"
            style={{ left: `${xy(active).x}%`, top: `${xy(active).y}%` }}
          />
        )}
        {transfers
          .filter((t) => t.date >= first.date && t.date <= last.date)
          .map((t) => {
            const point = chosen.filter((p) => p.date <= t.date).at(-1) ?? first;
            return (
              <a
                key={t.id}
                className="ui-transfer-dot"
                aria-label={`${t.amount_cents >= 0 ? "Deposit" : "Withdrawal"} ${fmt(Math.abs(t.amount_cents))} on ${fmtDate(t.date)}`}
                href={`/t/${t.id}`}
                style={{
                  left: `${((Date.parse(t.date) - start) / span) * 100}%`,
                  top: `${xy(point).y}%`,
                }}
              />
            );
          })}
      </div>
      <div className="ui-chart-dates">
        <span>{fmtDate(first.date)}</span>
        <span>{fmtDate(last.date)}</span>
      </div>
      {chosen.slice(1).some((p, i) => estimatedSegment(chosen[i], p)) && (
        <p className="ui-caption">Dashed: no reading that day.</p>
      )}
      <SegmentedControl label="Investment range">
        {VALUE_RANGES.map((r) => (
          <button
            type="button"
            key={r}
            aria-pressed={range === r}
            onClick={() => {
              setDay(null);
              setRange(r);
            }}
          >
            {r}
          </button>
        ))}
      </SegmentedControl>
    </section>
  );
}

import { fmt, fmtDate } from "@/lib/money";
import { spendingScale, tickLabel } from "@/lib/chart-scale";
import { valueChange, type ValuePoint } from "@/lib/investments";

// Value over time as a line, read like Stocks: scrub anywhere on the plot and a crosshair snaps to the nearest day with its value.
// Labels are HTML so they stay 11px at any width; the SVG only draws the line.
export function ValueChart({
  points,
  label,
  change,
  selected,
  onSelect,
}: {
  points: Pick<ValuePoint, "date" | "value_cents" | "balances">[];
  label: string;
  change?: { cents: number; label: string };
  selected?: string;
  onSelect?: (date: string) => void;
}) {
  if (!points.length) return null;
  const latest = points.at(-1)!;
  const shown = change ?? {
    cents: valueChange(points[0], latest),
    label: `since ${fmtDate(points[0].date)}`,
  };
  const heading = (
    <span>
      <span className="block text-sm text-muted">{label}</span>
      <span className="block text-[clamp(1.6rem,7vw,2.5rem)] [overflow-wrap:anywhere] font-semibold leading-none tracking-[-0.015em] [font-variant-numeric:lining-nums_tabular-nums]">
        {fmt(latest.value_cents)}
      </span>
    </span>
  );
  if (points.length < 2) return <figure className="border-b border-line py-4">{heading}</figure>;
  const { min, max, ticks } = spendingScale(
    points.map((p) => p.value_cents),
    false,
  );
  const start = Date.parse(points[0].date);
  const span = Date.parse(latest.date) - start || 1;
  const xy = points.map((p) => ({
    ...p,
    x: ((Date.parse(p.date) - start) / span) * 100,
    y: 100 - ((p.value_cents - min) / (max - min)) * 100,
  }));
  // Each reading owns the strip halfway to its neighbors, so the whole plot is the hit target.
  const strips = xy.map((p, i) => [
    i ? (xy[i - 1].x + p.x) / 2 : 0,
    i < xy.length - 1 ? (p.x + xy[i + 1].x) / 2 : 100,
  ]);
  const chosen = xy.find((p) => p.date === selected);
  return (
    <figure className="border-b border-line py-4">
      <figcaption className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        {heading}
        <span
          className={`whitespace-nowrap text-xs ${shown.cents < 0 ? "text-rose-400" : "text-muted"}`}
        >
          {shown.cents >= 0 ? "+" : "−"}
          {fmt(Math.abs(shown.cents))} {shown.label}
        </span>
      </figcaption>
      <div className="relative mt-6 h-56 lg:h-72">
        <div aria-hidden="true" className="absolute inset-0">
          {ticks.map((v) => (
            <div
              key={v}
              className="absolute inset-x-0 flex h-0 items-center gap-3"
              style={{ bottom: `${((v - min) / (max - min)) * 100}%` }}
            >
              <span className="w-16 shrink-0 text-right text-[11px] text-muted">
                {tickLabel(v, ticks, max)}
              </span>
              <span className="h-px flex-1 bg-(--chart-grid)" />
            </div>
          ))}
        </div>
        <div className="absolute inset-y-0 left-[76px] right-0">
          <svg
            role="img"
            aria-label={`${label} from ${fmtDate(points[0].date)} to ${fmtDate(latest.date)}: ${fmt(points[0].value_cents)} to ${fmt(latest.value_cents)}`}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
          >
            <polyline
              points={xy.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="none"
              stroke="var(--chart-ink)"
              strokeWidth="1.5"
              strokeLinejoin="miter"
              strokeLinecap="butt"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <span
            aria-hidden="true"
            className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent"
            style={{ left: "100%", top: `${xy.at(-1)!.y}%` }}
          />
          {chosen && (
            <>
              <span
                aria-hidden="true"
                className="absolute inset-y-0 w-px bg-foreground/30"
                style={{ left: `${chosen.x}%` }}
              />
              <span
                aria-hidden="true"
                className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent"
                style={{ left: `${chosen.x}%`, top: `${chosen.y}%` }}
              />
            </>
          )}
          <ol className="absolute inset-0">
            {xy.map((p, i) => {
              const [a, b] = strips[i];
              const at = `${((p.x - a) / (b - a)) * 100}%`;
              return (
                <li
                  key={p.date}
                  tabIndex={onSelect ? undefined : 0}
                  data-chart-point=""
                  aria-label={`${fmtDate(p.date)}: ${fmt(p.value_cents)}`}
                  className="group absolute inset-y-0 focus-visible:outline-none"
                  style={{ left: `${a}%`, width: `${b - a}%` }}
                >
                  {onSelect && (
                    <button
                      type="button"
                      className="absolute inset-0 z-1 cursor-pointer"
                      onKeyDown={(event) => {
                        const keys: Record<string, number> = {
                          ArrowLeft: i - 1,
                          ArrowRight: i + 1,
                          Home: 0,
                          End: xy.length - 1,
                        };
                        if (!Object.hasOwn(keys, event.key)) return;
                        event.preventDefault();
                        const next = Math.min(xy.length - 1, Math.max(0, keys[event.key]));
                        onSelect(xy[next].date);
                        event.currentTarget
                          .closest("ol")
                          ?.querySelectorAll("button")
                          [next]?.focus();
                      }}
                      tabIndex={
                        selected ? (selected === p.date ? 0 : -1) : i === xy.length - 1 ? 0 : -1
                      }
                      aria-label={`Show balances on ${fmtDate(p.date)}`}
                      aria-pressed={p.date === selected}
                      onClick={() => onSelect(p.date)}
                    />
                  )}
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 hidden w-px bg-foreground/30 group-hover:block group-focus-visible:block group-has-focus-visible:block"
                    style={{ left: at }}
                  />
                  <span
                    aria-hidden="true"
                    className="absolute hidden size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-4 ring-foreground/15 group-hover:block group-focus-visible:block group-has-focus-visible:block"
                    style={{ left: at, top: `${p.y}%` }}
                  />
                  <span
                    aria-hidden="true"
                    className={`pop material-raised pointer-events-none absolute bottom-full z-10 mb-2 hidden w-max rounded-lg px-3 py-2 text-xs group-hover:block group-focus-visible:block group-has-focus-visible:block ${p.x < 20 ? "" : p.x > 80 ? "-translate-x-full" : "-translate-x-1/2"}`}
                    style={{ left: at }}
                  >
                    <span className="block text-muted">{fmtDate(p.date)}</span>
                    <strong className="mt-1 block text-sm font-semibold">
                      {fmt(p.value_cents)}
                    </strong>
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
      <div className="mt-2 flex justify-between pl-[76px] text-[11px] text-muted">
        <span>{fmtDate(points[0].date)}</span>
        <span>{fmtDate(latest.date)}</span>
      </div>
    </figure>
  );
}

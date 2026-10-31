import type { ValuePoint } from "./investments";

export const VALUE_RANGES = ["1M", "3M", "YTD", "1Y", "ALL"] as const;
export type ValueRange = (typeof VALUE_RANGES)[number];
export function rangeStart(range: Exclude<ValueRange, "ALL">, asOf: string) {
  const end = new Date(`${asOf}T12:00:00Z`),
    start = new Date(end);
  if (range === "YTD") start.setUTCMonth(0, 1);
  else if (range === "1Y") start.setUTCFullYear(start.getUTCFullYear() - 1);
  else {
    const day = start.getUTCDate();
    start.setUTCDate(1);
    start.setUTCMonth(start.getUTCMonth() - (range === "1M" ? 1 : 3));
    const last = new Date(
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0),
    ).getUTCDate();
    start.setUTCDate(Math.min(day, last));
  }
  return start.toISOString().slice(0, 10);
}
export function rangePoints(points: ValuePoint[], range: ValueRange, asOf: string) {
  if (range === "ALL") return points;
  const date = rangeStart(range, asOf),
    prior = points.filter((p) => p.date < date).at(-1),
    chosen = points.filter((p) => p.date >= date);
  return prior && chosen[0]?.date !== date
    ? [{ ...prior, date, estimated: true }, ...chosen]
    : chosen;
}
export const estimatedSegment = (a: ValuePoint, b: ValuePoint) =>
  !!a.estimated ||
  !!b.estimated ||
  a.complete === false ||
  b.complete === false ||
  Date.parse(b.date) - Date.parse(a.date) > 86400000;

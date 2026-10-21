export function compactDateRange(start: string | null, end: string | null) {
  if (!start) return "Dates not set";
  const a = new Date(`${start}T12:00:00Z`),
    b = new Date(`${end ?? start}T12:00:00Z`);
  const format = (d: Date, opts: Intl.DateTimeFormatOptions) =>
    d.toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
  if (!end || end === start) return format(a, { month: "short", day: "numeric", year: "numeric" });
  if (a.getUTCFullYear() !== b.getUTCFullYear())
    return `${format(a, { month: "short", day: "numeric", year: "numeric" })} – ${format(b, { month: "short", day: "numeric", year: "numeric" })}`;
  return a.getUTCMonth() === b.getUTCMonth()
    ? `${format(a, { month: "short", day: "numeric" })}–${b.getUTCDate()}, ${a.getUTCFullYear()}`
    : `${format(a, { month: "short", day: "numeric" })} – ${format(b, { month: "short", day: "numeric", year: "numeric" })}`;
}

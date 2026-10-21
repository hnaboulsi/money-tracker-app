// Parses "-12.34", "$1,234.50", "(12.34)", ".5", "-12.3400" into integer cents without floats.
export function toCents(input: string): number {
  let s = input.trim().replace(/[$,\s]/g, "");
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    neg = !neg;
    s = s.slice(1);
  } else if (s.startsWith("+")) s = s.slice(1);
  const m = /^(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[1] === "" && !m[2])) throw new Error(`Not an amount: "${input}"`);
  const frac = (m[2] ?? "").padEnd(3, "0");
  const exact =
    BigInt(m[1] || "0") * BigInt(100) +
    BigInt(frac.slice(0, 2)) +
    BigInt(Number(frac[2]) >= 5 ? 1 : 0);
  if (exact > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("Amount is too large for exact cent precision");
  const cents = Number(exact);
  return neg && cents ? -cents : cents;
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const fmt = (cents: number) => usd.format(cents / 100 + 0);
// "+$5.00" or "−$5.00", for a change.
export const fmtSigned = (cents: number) => `${cents >= 0 ? "+" : "−"}${fmt(Math.abs(cents))}`;
export const oweLabel = (c: number, settled = false) =>
  c > 0
    ? `owes you ${fmt(c)}`
    : c < 0
      ? `you owe ${fmt(-c)}`
      : settled
        ? "settled"
        : "balance $0.00";
// a pledge goes either way: + promised to you, − you promised them
export const pledgeLabel = (c: number) =>
  c >= 0 ? `pledged to you ${fmt(c)}` : `you pledged ${fmt(-c)}`;

// Calendar date (YYYY-MM-DD) in the owner's timezone.
export const dateIn = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: process.env.TZ_NAME || "America/Los_Angeles",
  }).format(d);
export const today = () => dateIn(new Date());
// Epoch seconds at local midnight starting `date`, so request windows follow calendar days across daylight saving.
export const dayStart = (date: string) => {
  const offset = (ms: number) => {
    const name =
      new Intl.DateTimeFormat("en-US", {
        timeZone: process.env.TZ_NAME || "America/Los_Angeles",
        timeZoneName: "longOffset",
      })
        .formatToParts(new Date(ms))
        .find((p) => p.type === "timeZoneName")?.value ?? "";
    const m = name.match(/GMT([+-])(\d{2}):(\d{2})/);
    return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60000 : 0;
  };
  const utc = Date.parse(`${date}T00:00:00Z`);
  return Math.floor((utc - offset(utc - offset(utc))) / 1000);
};
// "Oct 21, 2026": how every page shows a calendar date (stored as YYYY-MM-DD; date inputs keep that form)
export const fmtDate = (d: string | null | undefined) => {
  if (!d || typeof d !== "string" || d.length < 10) return "";
  const dt = new Date(`${d.slice(0, 10)}T12:00:00Z`);
  return isNaN(dt.getTime())
    ? d
    : dt.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      });
};
// "Oct 24, 2026, 4:33 AM PDT": a timestamp in the owner's timezone (the server clock is UTC).
export const stamp = (iso: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone: process.env.TZ_NAME || "America/Los_Angeles",
  }).format(new Date(iso));

export const addDays = (date: string, days: number) =>
  new Date(Date.parse(date + "T00:00:00Z") + days * 864e5).toISOString().slice(0, 10);
export const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

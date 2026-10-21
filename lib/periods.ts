import { addDays } from "./money";

const LEN = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 } as const;
export type Period = keyof typeof LEN;

// Credit period containing `day`: calendar periods start Jan 1; anniversary ones start on the card's open date.
// Month-end anchors clamp (opened Jan 31 → monthly periods start Feb 28/29, Mar 31, ...).
export function creditPeriod(
  day: string,
  period: Period,
  resets: "calendar" | "anniversary",
  openDate?: string | null,
) {
  const len = LEN[period];
  const anchor = resets === "anniversary" && openDate ? openDate : "2000-01-01";
  const aMonth = Number(anchor.slice(5, 7)) - 1;
  const aDay = Number(anchor.slice(8, 10));
  const t = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
  let s = t - ((((t - aMonth) % len) + len) % len);
  if (at(s, aDay) > day) s -= len;
  return { start: at(s, aDay), next: at(s + len, aDay) };
}

export const nextFeeDate = (day: string, feeDate: string) =>
  creditPeriod(addDays(day, -1), "annual", "anniversary", feeDate).next;

function at(monthIndex: number, day: number) {
  const y = Math.floor(monthIndex / 12);
  const m = monthIndex % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

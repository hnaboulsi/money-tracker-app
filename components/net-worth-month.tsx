"use client";
import { useState } from "react";
import { fmt, fmtDate } from "@/lib/money";
import { ValueChart } from "./value-chart";

type WorthDay = {
  date: string;
  value_cents: number;
  accounts: { id: string; name: string; cents: number }[];
};

// One month, day by day. Picking a day on the chart shows that day's balances.
export function NetWorthMonth({
  days,
  label,
  change,
  initial,
  overview,
}: {
  overview?: boolean;
  days: WorthDay[];
  label: string;
  change?: { cents: number; label: string };
  initial: string;
}) {
  const [date, setDate] = useState(initial);
  const day = days.find((d) => d.date === date) ?? days.at(-1)!;
  const before = days[days.indexOf(day) - 1];
  const previous = new Map(before?.accounts.map((a) => [a.id, a]));
  const current = new Map(day.accounts.map((a) => [a.id, a]));
  const changes = Array.from(new Set([...current.keys(), ...previous.keys()]))
    .map((id) => ({
      id,
      name: (current.get(id) ?? previous.get(id)!).name,
      delta: (current.get(id)?.cents ?? 0) - (previous.get(id)?.cents ?? 0),
      note: !previous.has(id)
        ? "First recorded balance"
        : !current.has(id)
          ? "No balance reported"
          : "",
    }))
    .filter((a) => a.delta)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const signed = (v: number) => (v > 0 ? "+" : "") + fmt(v);
  const active = !overview || !!date;
  return (
    <>
      <ValueChart
        points={days}
        label={label}
        change={change}
        selected={active ? day.date : undefined}
        onSelect={setDate}
      />
      {!active && days.length > 1 && (
        <p className="text-sm text-muted">Select a point to see which accounts changed.</p>
      )}
      {active && (
        <section id="day-balances" className="flex flex-col gap-3" aria-live="polite">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-medium">
              {fmtDate(day.date)} · {fmt(day.value_cents)}
            </h2>
            {overview && (
              <button className="min-h-11 text-sm text-accent" onClick={() => setDate("")}>
                Reset
              </button>
            )}
          </div>
          {before && (
            <div className="text-sm">
              <p className="text-muted">
                {signed(day.value_cents - before.value_cents)} since {fmtDate(before.date)}
              </p>
              {changes.map((a) => (
                <div
                  key={a.id}
                  className="flex items-baseline justify-between gap-3 border-b border-line py-2"
                >
                  <span className="min-w-0 wrap-anywhere">
                    {a.name}
                    {a.note && <small className="block text-muted">{a.note}</small>}
                  </span>
                  <span className="shrink-0 tabular-nums">{signed(a.delta)}</span>
                </div>
              ))}
            </div>
          )}
          {(!overview || !before) && (
            <div className="ui-card ui-table-card">
              <table className="ui-table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th className="text-right">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {day.accounts
                    .filter((a) => a.cents)
                    .map((a) => (
                      <tr key={a.id}>
                        <td>{a.name}</td>
                        <td className="text-right">{fmt(a.cents)}</td>
                      </tr>
                    ))}
                  <tr className="font-semibold">
                    <td>Net worth</td>
                    <td className="text-right">{fmt(day.value_cents)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}

import Link from "next/link";
import { NetWorthMonth } from "@/components/net-worth-month";
import { PageHeader, SegmentedControl } from "@/components/ui";
import { valueChange, type ValuePoint } from "@/lib/investments";
import { addDays, fmt, fmtDate, fmtSigned, today } from "@/lib/money";
import { firstPosted, netWorth, netWorthOn } from "@/lib/net-worth";
import { daysFrom, monthEnd, rangeDates, WORTH_RANGES } from "@/lib/net-worth-days";

const monthName = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const dayName = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
// Phones have room for whole dollars only.
function Money({ text }: { text: string }) {
  const [dollars, cents] = text.split(".");
  return (
    <>
      {dollars}
      <span className="max-sm:hidden">.{cents}</span>
    </>
  );
}

export default async function NetWorth({ searchParams }: PageProps<"/net-worth">) {
  const [params, { accounts, snapshots }] = await Promise.all([searchParams, netWorth()]);
  const asOf = today(),
    first = snapshots[0]?.date ?? asOf,
    thisMonth = asOf.slice(0, 7);
  const param = (key: string) => (typeof params[key] === "string" ? params[key] : "");
  const month =
    /^\d{4}-(0[1-9]|1[0-2])$/.test(param("month")) &&
    param("month") >= first.slice(0, 7) &&
    param("month") <= thisMonth
      ? param("month")
      : "";
  const range = WORTH_RANGES.find((r) => r === param("range")) ?? "ALL";

  const [all, points] = await Promise.all([
    netWorthOn(rangeDates("ALL", first, asOf)),
    month
      ? netWorthOn(daysFrom(`${month}-01`, [monthEnd(`${month}-01`), asOf].sort()[0]))
      : range === "ALL"
        ? null
        : netWorthOn(rangeDates(range, first, asOf)),
  ]);
  if (!all.length)
    return (
      <div className="ui-page">
        <PageHeader title="Net worth" summary="No account balances yet." />
      </div>
    );
  const now = all.at(-1)!,
    start = all[0],
    shown = points ?? all;
  const kinds = new Map(accounts.map((a) => [a.id!, a]));
  const missing = now.balances!.filter(
    (b) =>
      b.value_cents &&
      [start, shown[0]].some((p) =>
        p.balances!.some((s) => s.account_id === b.account_id && s.value_cents == null),
      ),
  );
  const opened = await firstPosted(missing.map((b) => b.account_id));

  const sum = (p: ValuePoint, wanted: (kind: string | null | undefined) => boolean) =>
    p.balances!.reduce(
      (s, b) => (wanted(kinds.get(b.account_id)?.kind) ? s + (b.value_cents ?? 0) : s),
      0,
    );
  const assets = now.balances!.reduce((s, b) => s + Math.max(b.value_cents ?? 0, 0), 0);
  const rows = all
    .map((p, i) => {
      const before = all[i - 1],
        current = p.date.startsWith(thisMonth),
        from =
          before && before.date >= `${thisMonth}-01` ? addDays(before.date, 1) : `${thisMonth}-01`;
      return {
        date: p.date,
        href: `/net-worth?month=${p.date.slice(0, 7)}${current ? `&day=${p.date}` : ""}`,
        name: !current
          ? monthName(p.date)
          : from === p.date
            ? dayName(p.date)
            : `${dayName(from)}–${+p.date.slice(8)}`,
        cash: sum(p, (k) => k !== "investment" && k !== "credit"),
        investments: sum(p, (k) => k === "investment"),
        cards: sum(p, (k) => k === "credit"),
        total: p.value_cents,
        change: before ? p.value_cents - before.value_cents : null,
      };
    })
    .reverse();
  const before = month ? all.findLast((p) => p.date < `${month}-01`) : undefined;

  return (
    <div className="ui-page">
      <PageHeader title="Net worth" />
      <SegmentedControl
        label="Net worth range"
        options={WORTH_RANGES.map((r) => ({
          label: r,
          href: r === "ALL" ? "/net-worth" : `/net-worth?range=${r}`,
          selected: !month && r === range,
        }))}
      />
      <NetWorthMonth
        key={month + range + param("day")}
        overview={!month}
        label={month ? monthName(`${month}-01`) : "Net worth"}
        initial={param("day")}
        change={
          month
            ? before && {
                cents: shown.at(-1)!.value_cents - before.value_cents,
                label: `in ${monthName(`${month}-01`)}`,
              }
            : {
                cents: valueChange(shown[0], now, opened),
                label: `since ${fmtDate(shown[0].date)}`,
              }
        }
        days={shown.map((p) => ({
          date: p.date,
          value_cents: p.value_cents,
          accounts: p
            .balances!.filter((b) => b.value_cents != null)
            .map((b) => ({
              id: b.account_id,
              name: kinds.get(b.account_id)?.name ?? "Account",
              cents: b.value_cents!,
            }))
            .sort((a, b) => b.cents - a.cents),
        }))}
      />
      <dl className="flex flex-wrap gap-x-10 gap-y-2 text-sm">
        <div>
          <dt className="text-muted">Assets today</dt>
          <dd>{fmt(assets)}</dd>
        </div>
        <div>
          <dt className="text-muted">Liabilities today</dt>
          <dd>{fmt(Math.abs(now.value_cents - assets))}</dd>
        </div>
      </dl>
      {rows.length > 1 && (
        <section id="months" className="flex flex-col gap-3">
          <h2 className="h2">By month</h2>
          <div className="ui-card ui-table-card overflow-x-auto">
            <table className="ui-table ui-worth-table">
              <thead>
                <tr>
                  <th>Month</th>
                  {["Cash", "Investments", "Cards", "Net worth", "Change"].map((h) => (
                    <th key={h} className="text-right">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.date}
                    className="relative"
                    aria-current={r.date.startsWith(month || "-") ? "true" : undefined}
                  >
                    <td className="whitespace-nowrap">
                      <Link href={r.href} className="after:absolute after:inset-0">
                        {r.name}
                      </Link>
                    </td>
                    {[r.cash, r.investments, r.cards].map((v, n) => (
                      <td key={n} className="text-right">
                        <Money text={fmt(v)} />
                      </td>
                    ))}
                    <td className="text-right font-semibold">
                      <Money text={fmt(r.total)} />
                    </td>
                    <td className="text-right">
                      {r.change == null ? "—" : <Money text={fmtSigned(r.change)} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

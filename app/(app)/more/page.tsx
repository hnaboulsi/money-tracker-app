import { AccentPicker } from "@/components/accent";
import { headers } from "next/headers";
import { signOut, saveSettings } from "@/app/actions";
import { AutoForm } from "@/components/auto-form";
import { Categories } from "@/components/categories";
import { DEMO } from "@/lib/demo";
import { db, maybe, must } from "@/lib/supabase";
import { fmt, today } from "@/lib/money";
import { tripStatus } from "@/lib/trips";
import { navigationIcon } from "@/lib/icon-map";
import { PageHeader, GroupedList, Row, IconTile } from "@/components/ui";
import { CopyButton } from "@/components/copy-button";

export default async function More() {
  const h = await headers(),
    supabase = await db();
  const [settings, followups, subs, credits, trips, inquiries] = await Promise.all([
    supabase
      .from("app_settings")
      .select("refunds_in_purchase_month,show_completed_followups")
      .maybeSingle()
      .then(maybe),
    supabase.from("followup_status").select("expected_cents,received_cents,closed").then(must),
    supabase.from("subscriptions").select("amount_cents,interval,cancelled_on").then(must),
    supabase.from("travel_credit_status").select("usable_cents").then(must),
    supabase.from("trips").select("starts_on,ends_on,cancelled").then(must),
    supabase
      .from("inquiries")
      .select("id", { count: "exact", head: true })
      .then((r) => {
        if (r.error) throw new Error(r.error.message);
        return r.count ?? 0;
      }),
  ]);
  const values: Record<string, string> = {
    "/subscriptions": `${fmt(Math.round(subs.filter((s) => !s.cancelled_on).reduce((v, s) => v + s.amount_cents * (s.interval === "monthly" ? 12 : 1), 0) / 12))}/mo`,
    "/wallet": fmt(credits.reduce((v, c) => v + c.usable_cents, 0)),
    "/benefits": fmt(
      followups
        .filter((f) => !f.closed)
        .reduce((v, f) => v + Math.max(0, f.expected_cents - f.received_cents), 0),
    ),
    "/trips": `${trips.filter((t) => tripStatus(t, today()) === "upcoming").length} upcoming`,
    "/inquiries": String(inquiries),
  };
  // The pages that have no tab of their own, grouped by what you come here to do.
  const sections: [string, [string, string, string?][]][] = [
    [
      "Accounts",
      [
        ["/accounts", "Accounts & sync", "Bank links, balances and sync status"],
        ["/net-worth", "Net worth"],
        ["/investments", "Investments"],
      ],
    ],
    [
      "Money",
      [
        ["/subscriptions", "Subscriptions"],
        [
          "/benefits",
          "Expected refunds & reimbursements",
          "Refunds, reimbursements and card credits",
        ],
        ["/credits", "Credits", "Card credits and cash received"],
        ["/wallet", "Wallet", "Gift cards and travel credits"],
      ],
    ],
    [
      "Travel & people",
      [
        ["/trips", "Trips"],
        ["/people", "People & IOUs"],
      ],
    ],
    [
      "Records",
      [
        ["/inquiries", "Credit inquiries"],
        ["/archive", "Archive", "Restore deleted records"],
      ],
    ],
  ];
  const calendar = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}/api/calendar/${process.env.CALENDAR_TOKEN}.ics`;
  const toggles: [string, string, boolean][] = [
    [
      "refunds_in_purchase_month",
      "Count refunds in the purchase’s month",
      settings?.refunds_in_purchase_month ?? true,
    ],
    [
      "show_completed_followups",
      "Show completed refunds and reimbursements",
      settings?.show_completed_followups ?? false,
    ],
  ];
  return (
    <div className="ui-page">
      <PageHeader title="More" />
      {sections.map(([title, links]) => (
        <GroupedList key={title} title={title}>
          {links.map(([href, label, subtitle]) => (
            <Row
              key={href}
              tile={<IconTile name={label} kind={navigationIcon(href)} />}
              title={label}
              subtitle={subtitle}
              value={values[href]}
              href={href}
            />
          ))}
        </GroupedList>
      ))}
      <GroupedList title="Appearance">
        <AccentPicker />
      </GroupedList>
      <GroupedList title="Settings">
        {toggles.map(([key, label, value]) => (
          <AutoForm key={key} action={saveSettings} feedback="inline" className="ui-row ui-setting">
            <input type="hidden" name="_setting" value={key} />
            <label htmlFor={`setting-${key}`} className="ui-row-copy ui-row-title">
              {label}
            </label>
            <input
              id={`setting-${key}`}
              className="ui-switch"
              type="checkbox"
              role="switch"
              name={key}
              defaultChecked={value}
            />
          </AutoForm>
        ))}
      </GroupedList>
      <Categories />
      <GroupedList title="Data">
        <a href="/api/export/transactions" download className="ui-row-link">
          <Row
            tile={<IconTile name="Export" kind="export" />}
            title="Export transactions"
            subtitle="CSV"
          />
        </a>
        <a href="/api/export" download className="ui-row-link">
          <Row
            tile={<IconTile name="Export" kind="export" />}
            title="Export all tables"
            subtitle="ZIP of CSV files"
          />
        </a>
        {!DEMO && process.env.CALENDAR_TOKEN && (
          <div className="ui-row">
            <span className="ui-row-copy">
              <span className="ui-row-title">Calendar feed</span>
              <code className="ui-row-subtitle wrap-anywhere select-all">{calendar}</code>
            </span>
            <CopyButton text={calendar} label="Copy calendar feed address" />
          </div>
        )}
      </GroupedList>
      {!DEMO && (
        <form action={signOut}>
          <button className="ui-button ui-destructive">Sign out</button>
        </form>
      )}
    </div>
  );
}

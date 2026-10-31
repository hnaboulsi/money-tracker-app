import Link from "next/link";
import { db, must } from "@/lib/supabase";
import { fmt, fmtDate } from "@/lib/money";
import { cardCreditSections, loadCardCredits } from "@/lib/cards";
import { InlineField } from "@/components/inline-field";
import { PageHeader } from "@/components/ui";

// Every card credit, per card. Cash received against the annual fee is kept apart from credits used on purchases.
export default async function Credits() {
  const supabase = await db();
  const [cards, { rows, travel }] = await Promise.all([
    supabase
      .from("cards")
      .select("id, name, account_id, closed_on")
      .order("closed_on", { nullsFirst: true })
      .order("name")
      .then(must),
    loadCardCredits(supabase),
  ]);
  const purchaseIds = [
    ...new Set(
      rows.flatMap((t) => (t.refund_kind === "credit" && t.refund_of ? [t.refund_of] : [])),
    ),
  ];
  const purchases = purchaseIds.length
    ? must(
        await supabase.from("transactions").select("id, memo:display_name").in("id", purchaseIds),
      )
    : [];
  const paidFor = new Map(purchases.map((p) => [p.id, p.memo]));

  const sections = cardCreditSections(cards, { rows, travel });

  const Row = ({ t, detail }: { t: (typeof rows)[number]; detail?: string }) => (
    <details className="group">
      <summary className="group-row list-none">
        <span className="min-w-0 flex-1">
          <span className="block truncate">{t.memo}</span>
          <span className="block truncate text-xs text-muted">
            {[fmtDate(t.date), detail].filter(Boolean).join(" · ")}
          </span>
          {t.note && (
            <span className="block truncate text-xs text-muted group-open:hidden">{t.note}</span>
          )}
        </span>
        <span className="shrink-0 tabular-nums">{fmt(t.amount_cents)}</span>
        <span aria-hidden="true" className="disclosure-indicator" />
      </summary>
      <div className="ui-detail">
        <InlineField
          id={t.id}
          field="note"
          value={t.note}
          label={t.memo}
          className="text-xs text-muted"
        />
        <Link href={`/t/${t.id}`} className="ui-text-link">
          Open transaction
        </Link>
      </div>
    </details>
  );

  return (
    <div className="ui-page">
      <PageHeader title="Credits" caption="Cash received and credits used, per card" />
      {sections.length ? (
        sections.map(
          ({
            c,
            money,
            used,
            travel: trips,
            fees_net_cents,
            cash_recovered_cents,
            credits_redeemed_cents,
          }) => (
            <section key={c.id}>
              <h2 className="h2">
                {c.name}
                {c.closed_on && <span className="text-muted"> · closed</span>}
              </h2>
              <div className="group-list">
                <div className="group-row text-sm">
                  <span className="flex-1 text-muted">Annual fees, after refunds</span>
                  <span className="tabular-nums">{fmt(fees_net_cents)}</span>
                  <span aria-hidden="true" className="disclosure-indicator invisible" />
                </div>
                <details>
                  <summary className="group-row list-none font-medium">
                    <span className="flex-1">Cash received</span>
                    <span className="tabular-nums text-emerald-400">
                      {fmt(cash_recovered_cents)}
                    </span>
                    <span aria-hidden="true" className="disclosure-indicator" />
                  </summary>
                  {!!money.length && (
                    <div className="ui-subrows">
                      {money.map((t) => (
                        <Row key={`${t.id}-${t.amount_cents}`} t={t} />
                      ))}
                    </div>
                  )}
                </details>
                <details>
                  <summary className="group-row list-none font-medium">
                    <span className="flex-1">Credits used</span>
                    <span className="tabular-nums">{fmt(credits_redeemed_cents)}</span>
                    <span aria-hidden="true" className="disclosure-indicator" />
                  </summary>
                  {used.length + trips.length > 0 && (
                    <div className="ui-subrows">
                      {used.map((t) => (
                        <Row
                          key={t.id}
                          t={t}
                          detail={
                            t.refund_of
                              ? `paid for ${paidFor.get(t.refund_of) ?? "a purchase"}`
                              : undefined
                          }
                        />
                      ))}
                      {trips.map((u) => (
                        <Link key={u.id} href="/wallet" className="group-row">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{u.credit}</span>
                            <span className="block truncate text-xs text-muted">
                              {[u.used_on && fmtDate(u.used_on), u.memo]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums">{fmt(u.amount_cents)}</span>
                        </Link>
                      ))}
                    </div>
                  )}
                </details>
              </div>
            </section>
          ),
        )
      ) : (
        <p className="empty">No card credits yet.</p>
      )}
    </div>
  );
}

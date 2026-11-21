import Link from "next/link";
import { db, must } from "@/lib/supabase";
import { fmt, stamp } from "@/lib/money";
import { Form } from "@/components/form";
import { restoreArchived } from "@/app/actions";
import { PageHeader } from "@/components/ui";

const KIND: Record<string, string> = {
  transactions: "Transaction",
  ious: "IOU",
  people: "Person",
  holdings: "Holding",
  cards: "Card",
  card_credits: "Card credit",
  credit_uses: "Card credit use",
  inquiries: "Credit inquiry",
  points_programs: "Points program",
  followups: "Expected refund",
  followup_receipts: "Refund receipt",
  card_statements: "Card statement",
  card_payments: "Card payment",
  flights: "Flight",
  travel_credits: "Wallet credit",
  travel_credit_uses: "Wallet credit use",
  trips: "Trip",
  trip_items: "Itinerary item",
  subscriptions: "Subscription",
  accounts: "Account",
};

export default async function Archive({ searchParams }: PageProps<"/archive">) {
  const page = Math.max(0, Math.floor(Number((await searchParams).page) || 0));
  const rows = must(
    await (
      await db()
    )
      .from("archive")
      .select("id, table_name, row, archived_at")
      .order("archived_at", { ascending: false })
      .order("id")
      .range(page * 100, page * 100 + 100),
  );
  const more = rows.length > 100;
  rows.length = Math.min(rows.length, 100);
  return (
    <div className="ui-page">
      <PageHeader title="Archive" caption="Deleted records stay here, and you can restore them." />
      {rows.length === 0 ? (
        <p className="empty">Nothing deleted.</p>
      ) : (
        <ul className="group-list">
          {rows.map((a) => {
            const r = a.row as Record<string, string | number | null>;
            return (
              <li key={a.id} className="group-row">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    {r.memo ||
                      r.name ||
                      r.title ||
                      r.issuer ||
                      r.symbol ||
                      r.bureau ||
                      r.route ||
                      KIND[a.table_name] ||
                      a.table_name}
                    {r.amount_cents != null && ` · ${fmt(Number(r.amount_cents))}`}
                  </span>
                  <span className="text-xs text-muted">
                    {KIND[a.table_name] ?? a.table_name} · deleted {stamp(a.archived_at)}
                  </span>
                </span>
                <Form action={restoreArchived}>
                  <input type="hidden" name="id" value={a.id} />
                  <button className="btn">Restore</button>
                </Form>
              </li>
            );
          })}
        </ul>
      )}
      {(page > 0 || more) && (
        <nav aria-label="Archive pages" className="ui-pager">
          {page > 0 && (
            <Link className="btn" href={`?page=${page - 1}`}>
              Newer
            </Link>
          )}
          {more && (
            <Link className="btn" href={`?page=${page + 1}`}>
              Older
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}

// Read-only SQL, for questions the other tools do not answer.
import postgres from "postgres";
import { z } from "zod";
import { defineTool, READ } from "./tool";

const QUERY_HELP = `Run one read-only SQL SELECT against the owner's money database (Postgres). Max 500 rows, 5 s: page through more with order by and limit/offset.
Discover tables: select table_name, column_name, data_type, col_description((table_schema||'.'||table_name)::regclass, ordinal_position) as doc from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position
Deleted rows live in archive (table_name, row jsonb, archived_at) and never expire. Never recreate a deleted transaction; restore the archived row instead. Card payments and transfers between the owner's accounts have spending_type=transfer and are not spending; spending_entries nets refunds, categorized credits/reimbursements and IOU repayments against the purchase's category. Key facts: amounts are integer cents; transactions.amount_cents < 0 is money out. Views: person_balances (IOU balance per person, + = they owe the owner; pledges are excluded and shown as pledged_cents), iou_status (per person and purchase: owed_cents, repaid_cents, status unpaid/partial/paid; ious.payment_id = the incoming money that repaid it, ious.cash = repaid outside synced accounts; record_repayment writes these; one owed IOU per person per purchase), holding_gains (investments with unrealized gain), spending_entries (shared UI/MCP spending policy: sum spent_cents by category, date follows the refund timing setting: linked refunds default to the purchase month, or use their posting month when configured; linked refunds reduce original category), followup_status (expected_cents vs received_cents; credit_id null = refund). card_statement_status shows full statement balance vs paid/planned/scheduled; latest cycles are separate from unresolved earlier cycles and schedules; never add balances across cycles, and verify earlier payments with the issuer before arranging more money. Card payments never send money. Views also: category_counts (category, n): categories already in use, most used first; reuse these names. investment_snapshots (account_id, date, value_cents) holds one synced balance per account per day for every account kind, signed like the app (cards negative); filter by accounts.kind = 'investment' for portfolio value, or sum historical balances regardless of current hidden status for net worth. Hidden is a display preference, not a closure date. Missing balances are unknown, not zero; carried balances are estimates. Never add holdings or transaction totals on top of account snapshots. estimated = true rows are calculated from transactions (investments at cost), not reported by a sync. Wallet: travel_credit_status holds one-time stored value (type travel, gift_card, store_credit, promo; remaining_cents is nominal, usable_cents excludes expired and used-up value; expiry_status is unknown, no_expiration or expired (expired has no usable value even when expires_on is null); travel_credit_uses normally track redemption only; expense_category opts a dated gift/store-credit use into spending when acquisition was not expensed, with no duplicate linked purchase). card_credits + credit_uses are recurring card benefits, kept apart. Trips: trips (transaction_ids = charges paid for it), trip_items (manual itinerary), flights.trip_id. Link a charge to its flight when it paid for that flight, otherwise link it to the trip. A trip item labels one of that trip’s charges. Prefer the get_*, search and review tools for standard analysis; category splits live in transaction_allocations. Income is separate from spending. The owner-designated Personal Income category classifies Automatic incoming money as income; other categories do not infer income. Incoming money with no category waits in Uncategorized like any other row; link it as a refund or repayment, or give it a category. Categorized Automatic credits and repayments reduce spending. Never count credit-card payments/transfers or pending rows as spending, or expected credits as received funds.`;

let sql: postgres.Sql | undefined;
async function query(text: string) {
  // The mcp_reader role is the boundary, not this wrapper: it has SELECT-only grants and read-only transactions.
  sql ??= postgres(process.env.MCP_READER_DATABASE_URL!, {
    max: 1,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 8,
  });
  const q = text.trim().replace(/;\s*$/, "");
  const rows = await sql.begin("read only", async (tx) => {
    // The connection is reused, and a query can change session settings or take session locks: reset both every call.
    await tx.unsafe("set local statement_timeout = '5s'");
    // simple: false sends one prepared statement, so "select 1) q; commit; ..." is refused instead of run.
    try {
      return await tx.savepoint((sp) =>
        sp.unsafe(`select * from (${q}) q limit 501`, [], { simple: false } as never),
      );
    } finally {
      await tx.unsafe("select pg_advisory_unlock_all()");
      await tx.unsafe("reset all");
    }
  });
  return { rows: rows.slice(0, 500), truncated: rows.length > 500 };
}

export const queryTools = {
  query: defineTool({
    title: "Query money data (read-only SQL)",
    description: QUERY_HELP,
    annotations: READ,
    input: z.object({ sql: z.string() }),
    run: (_db, { sql }) => query(sql),
  }),
};

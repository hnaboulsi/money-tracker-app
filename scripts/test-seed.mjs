// Synthetic fixtures only. Refuse every non-loopback database.
import postgres from "postgres";
const url = process.env.TEST_DATABASE_URL;
if (!url || !["127.0.0.1", "localhost"].includes(new URL(url).hostname))
  throw Error("TEST_DATABASE_URL must target a disposable local database");
const sql = postgres(url, { max: 1 });
const id = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const rows = {
  accounts: [
    { id: id(1), name: "Test Checking", kind: "checking" },
    { id: id(2), name: "Test Credit", kind: "credit" },
    { id: id(3), name: "Test Investments", kind: "investment" },
    { id: id(4), name: "Test Hidden", kind: "cash", hidden: true },
  ],
  transactions: [
    {
      id: id(10),
      account_id: id(2),
      date: "2026-11-10",
      amount_cents: -4200,
      memo: "Test Market",
      category: "Food",
      note: "Initial note",
    },
    {
      id: id(11),
      account_id: id(1),
      date: "2026-11-09",
      amount_cents: 300000,
      memo: "Test Payroll",
      spending_type: "income",
    },
    {
      id: id(12),
      account_id: id(2),
      date: "2026-11-08",
      amount_cents: -10000,
      memo: "Test Hotel",
      category: "Travel",
    },
    {
      id: id(13),
      account_id: id(1),
      date: "2026-11-11",
      amount_cents: 2000,
      memo: "Test Maya repayment",
    },
    {
      id: id(14),
      account_id: id(2),
      date: "2026-11-07",
      amount_cents: -1599,
      memo: "Test Music",
      category: "Subscriptions",
    },
    {
      id: id(15),
      account_id: id(2),
      date: "2026-10-07",
      amount_cents: -1599,
      memo: "Test Music",
      category: "Subscriptions",
    },
    {
      id: id(16),
      account_id: id(1),
      date: "2026-11-06",
      amount_cents: -2500,
      memo: "Test Uncategorized",
    },
    {
      id: id(17),
      account_id: id(1),
      date: "2026-11-06",
      amount_cents: -850,
      memo: "Test Pending",
      pending: true,
    },
    {
      id: id(18),
      account_id: id(2),
      date: "2026-11-01",
      amount_cents: -1234,
      memo: "Test Disposable",
      category: "Shopping",
    },
  ],
  people: [
    { id: id(20), name: "Test Maya" },
    { id: id(21), name: "Test Theo" },
  ],
  ious: [
    {
      id: id(22),
      person_id: id(20),
      transaction_id: id(10),
      amount_cents: 2100,
      date: "2026-11-10",
      memo: "Shared groceries",
    },
    {
      id: id(23),
      person_id: id(21),
      amount_cents: -3500,
      date: "2026-11-09",
      memo: "Initial standalone IOU",
    },
    {
      id: id(24),
      person_id: id(20),
      amount_cents: 500,
      date: "2026-11-10",
      memo: "Promise",
      pledge: true,
    },
  ],
  cards: [
    {
      id: id(40),
      name: "Test Rewards Card",
      account_id: id(2),
      annual_fee_cents: 9500,
      open_date: "2026-01-01",
      fee_date: "2026-01-01",
    },
  ],
  card_credits: [
    {
      id: id(41),
      card_id: id(40),
      name: "Test Dining Credit",
      amount_cents: 1000,
      period: "monthly",
    },
  ],
  card_statements: [
    {
      id: id(42),
      account_id: id(2),
      closes_on: "2026-10-25",
      due_on: "2026-11-20",
      balance_cents: 10000,
    },
  ],
  points_programs: [
    {
      id: id(50),
      name: "Test Miles",
      balance: 25000,
      expires_on: "2027-12-31",
    },
  ],
  subscriptions: [
    {
      id: id(60),
      name: "Test Music",
      amount_cents: 1599,
      interval: "monthly",
      match: "Test Music",
    },
  ],
  trips: [
    {
      id: id(70),
      name: "Test Winter Trip",
      destination: "Portland",
      starts_on: "2027-01-13",
      ends_on: "2027-01-16",
      transaction_ids: [id(12)],
    },
  ],
  flights: [
    {
      id: id(71),
      date: "2027-01-13",
      route: "DEN–PDX",
      airlines: "Test Air",
      program: "Test Miles",
      points: 10000,
      cash_cents: 560,
      trip_id: id(70),
    },
  ],
  trip_items: [
    {
      id: id(72),
      trip_id: id(70),
      kind: "hotel",
      title: "Test Hotel Stay",
      starts_on: "2027-01-13",
      ends_on: "2027-01-16",
      cash_cents: 10000,
      transaction_id: id(12),
    },
  ],
  travel_credits: [
    {
      id: id(80),
      issuer: "Test Air",
      name: "Test Credit",
      kind: "goodwill",
      amount_cents: 10000,
      expires_on: "2027-12-31",
    },
    {
      id: id(81),
      issuer: "Test Store",
      name: "Test Gift Card",
      kind: "purchased",
      type: "gift_card",
      amount_cents: 5000,
      expiry_status: "no_expiration",
    },
  ],
  holdings: [
    {
      id: id(90),
      account_id: id(3),
      symbol: "TEST",
      shares: 10,
      cost_basis_cents: 10000,
      market_value_cents: 12000,
    },
  ],
  inquiries: [
    {
      id: id(91),
      date: "2026-10-01",
      bureau: "experian",
      card_id: id(40),
      card_name: "Test Rewards Card",
      memo: "Initial inquiry",
    },
  ],
  followups: [
    {
      id: id(92),
      purchase_id: id(12),
      expected_cents: 1000,
      due_on: "2026-11-20",
      memo: "Expected refund",
    },
  ],
};
try {
  for (const [table, data] of Object.entries(rows)) {
    for (const row of data) await sql`insert into ${sql(table)} ${sql(row)} on conflict do nothing`;
    console.log(table, data.length);
  }
} finally {
  await sql.end();
}

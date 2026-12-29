// Made-up data for the demo: about 18 months for one invented person, ending at a chosen date.
// The same seed and date always give the same SQL. Activity continues 45 days past the date;
// demo/access.sql hides each row until its day arrives, so an older build still looks current.
//
//   node scripts/demo-seed.mjs --date 2026-05-01 > demo.sql
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const SEED = 20417;
const MONTHS = 18;
const AHEAD = 45;

export const todayInLosAngeles = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());

// --- small helpers -----------------------------------------------------------

const addDays = (date, days) =>
  new Date(Date.parse(date) + days * 864e5).toISOString().slice(0, 10);
const weekday = (date) => new Date(date).getUTCDay(); // 0 = Sunday
const dayOfMonth = (date) => Number(date.slice(8));
const firstOfMonth = (date, offset = 0) => {
  const [year, month] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 10);
};
const at = (date, time = "13:17:00") => `${date}T${time}Z`;

// A stable UUID for a name, so rows can refer to each other.
export function id(name) {
  const hex = createHash("md5").update(`demo:${name}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
}

function randomNumbers(seed) {
  let state = seed; // mulberry32
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const quote = (text) => `'${String(text).replaceAll("'", "''")}'`;
function literal(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value) && value.every((v) => typeof v === "string"))
    return `array[${value.map(quote).join(", ")}]`;
  if (typeof value === "object") return `${quote(JSON.stringify(value))}::jsonb`;
  return quote(value);
}
function insert(table, rows, casts = {}) {
  const columns = [...new Set(rows.flatMap(Object.keys))];
  const lines = rows.map(
    (row) => `(${columns.map((c) => literal(row[c]) + (casts[c] ?? "")).join(", ")})`,
  );
  const chunks = [];
  for (let i = 0; i < lines.length; i += 500) {
    chunks.push(
      `insert into ${table} (${columns.join(", ")}) values\n${lines.slice(i, i + 500).join(",\n")};`,
    );
  }
  return chunks.join("\n");
}

// --- the invented person -----------------------------------------------------

const ACCOUNTS = [
  {
    key: "checking",
    name: "Everyday Checking",
    kind: "checking",
    last4: "2041",
    org: "First Bank",
    opening: 5200_00,
  },
  {
    key: "travel",
    name: "Cascade Travel Card",
    kind: "credit",
    last4: "3308",
    org: "Cascade",
    opening: 0,
  },
  {
    key: "cash",
    name: "Everyday Cash Card",
    kind: "credit",
    last4: "9126",
    org: "First Bank",
    opening: 0,
  },
  {
    key: "dining",
    name: "Table Rewards Card",
    kind: "credit",
    last4: "5540",
    org: "Harbor Credit Union",
    opening: 0,
  },
  {
    key: "store",
    name: "Hearth & Home Card",
    kind: "credit",
    last4: "6682",
    org: "Harbor Credit Union",
    opening: 0,
  },
  {
    key: "brokerage",
    name: "Harbor Brokerage",
    kind: "investment",
    last4: "4419",
    org: "Harbor",
    opening: 16850_00,
  },
  {
    key: "retirement",
    name: "Work 401(k)",
    kind: "investment",
    last4: "8073",
    org: "Harbor",
    opening: 29300_00,
  },
];

const CARDS = [
  {
    key: "travel",
    color: "#2F6B7E",
    closes: 6,
    annual_fee_cents: 9500,
    opened: -820,
    program: "Alaska Mileage Plan",
    bonus: 40000,
  },
  { key: "cash", color: "#5B7F5A", closes: 12, annual_fee_cents: 0, opened: -1490 },
  {
    key: "dining",
    color: "#B4643C",
    closes: 19,
    annual_fee_cents: 0,
    opened: -590,
    program: "World of Hyatt",
    bonus: 25000,
  },
  { key: "store", color: "#8A6BA8", closes: 26, annual_fee_cents: 0, opened: -300 },
];

// [bank text, category, card, times a month, lowest and highest price]
const HABITS = [
  ["TRADER JOE S #153", "Food & Dining:Groceries", "cash", 3.8, 24, 88],
  ["SAFEWAY #1604", "Food & Dining:Groceries", "cash", 3.2, 9, 71],
  ["FRED MEYER 00147", "Food & Dining:Groceries", "cash", 2.1, 16, 82],
  ["SQ *COPPER KETTLE COFFEE", "Food & Dining:Coffee", "dining", 7.5, 4.25, 9.5],
  ["STARBUCKS STORE 08841", "Food & Dining:Coffee", "dining", 3, 4.45, 10.2],
  ["CHIPOTLE 11873", "Food & Dining:Restaurants", "dining", 2.4, 10.9, 16.4],
  ["SQ *NOODLE HOUSE", "Food & Dining:Restaurants", "dining", 2.2, 14, 31],
  ["SQ *TACO LUNA", "Food & Dining:Restaurants", "dining", 2.3, 11, 27],
  ["TST* LITTLE FERN", "Food & Dining:Restaurants", "dining", 1.1, 36, 84],
  ["DD *DOORDASH", "Food & Dining:Restaurants", "dining", 1.9, 19, 43],
  ["UBER *TRIP", "Transportation:Rideshare", "travel", 2.8, 9.4, 33],
  ["METRO TRANSIT FARE", "Transportation:Transit", "cash", 3.6, 2.8, 14],
  ["SHELL OIL 57442105", "Transportation:Gas", "cash", 2.1, 31, 54],
  ["CITY PARKING METER", "Transportation:Parking", "cash", 2.4, 1.8, 9],
  ["AMAZON.COM", "Shopping:General", "cash", 3.4, 9, 74],
  ["TARGET 00010942", "Shopping:General", "cash", 1.7, 13, 66],
  ["BARNES & NOBLE #2311", "Shopping:Books", "cash", 0.7, 11, 39],
  ["HEARTH & HOME #112", "Home:Household", "store", 2.7, 12, 96],
  ["WALGREENS #4410", "Health:Pharmacy", "cash", 1.3, 6, 31],
  ["CEDAR DENTAL CARE", "Health:Doctor", "cash", 0.15, 45, 140],
  ["REGAL CINEMAS 06521", "Entertainment:Movies", "dining", 0.9, 14, 37],
  ["TICKETMASTER", "Entertainment:Concerts", "travel", 0.35, 48, 132],
  ["SQ *FADE & CO BARBERS", "Personal Care", "cash", 0.9, 38, 45],
  ["SQ *WILDFLOWER STUDIO", "Gifts & Donations:Gifts", "cash", 0.4, 24, 62],
];

// [name, bank text, category, account, day of month, cents]
const MONTHLY_BILLS = [
  ["CEDAR COURT APTS WEB PMTS", "Housing:Rent", "checking", 1, 1895_00],
  ["CITY WATER BUREAU", "Utilities:Water", "checking", 9, 38_40],
  ["XFINITY INTERNET", "Utilities:Internet", "cash", 14, 60_00],
  ["VISIBLE WIRELESS", "Utilities:Phone", "cash", 21, 35_00],
  ["BOULDER BARN CLIMBING", "Health:Fitness", "travel", 3, 72_00],
  ["NORTHWEST FOOD BANK", "Gifts & Donations:Donations", "checking", 20, 25_00],
];

const SUBSCRIPTIONS = [
  {
    name: "Netflix",
    text: "NETFLIX.COM",
    day: 5,
    cents: 17_99,
    interval: "monthly",
    match: "netflix",
  },
  {
    name: "Spotify",
    text: "SPOTIFY USA",
    day: 11,
    cents: 11_99,
    interval: "monthly",
    match: "spotify",
  },
  {
    name: "iCloud storage",
    text: "APPLE.COM/BILL",
    day: 17,
    cents: 2_99,
    interval: "monthly",
    match: "apple.com/bill",
  },
  {
    name: "New York Times",
    text: "NYTIMES DIGITAL",
    day: 23,
    cents: 17_00,
    interval: "monthly",
    match: "nytimes",
  },
  {
    name: "Hulu",
    text: "HULU",
    day: 8,
    cents: 9_99,
    interval: "monthly",
    match: "hulu",
    cancelled: -140,
  },
  {
    name: "Amazon Prime",
    text: "AMAZON PRIME ANNUAL",
    offset: -88,
    cents: 139_00,
    interval: "yearly",
    match: "amazon prime",
  },
  {
    name: "1Password",
    text: "1PASSWORD",
    offset: -201,
    cents: 35_88,
    interval: "yearly",
    match: "1password",
  },
];

// --- the generator -----------------------------------------------------------

export function demoData({ date: end, seed = SEED }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) throw new Error("--date must be YYYY-MM-DD");
  const random = randomNumbers(seed);
  const price = (low, high) => Math.round((low + (high - low) * random() ** 1.6) * 100);
  const start = firstOfMonth(end, -(MONTHS - 1));
  const last = addDays(end, AHEAD);
  const day = (offset) => addDays(end, offset);
  const days = [];
  for (let d = start; d <= last; d = addDays(d, 1)) days.push(d);
  const account = (key) => id(`account ${key}`);

  const transactions = [];
  // Signed cents: money out is negative. `key` names the row so others can link to it.
  function add(date, accountKey, cents, text, category, extra = {}) {
    const { key = `transaction ${transactions.length}`, ...columns } = extra;
    const row = {
      id: id(key),
      account_id: account(accountKey),
      date,
      amount_cents: cents,
      memo: text,
      description: text,
      category,
      spending_type: "auto",
      refund_of: null,
      refund_kind: null,
      note: null,
      tags: [],
      source: "simplefin",
      source_id: `demo-${transactions.length}`,
      pending: false,
      matched_at: null,
      bank_observed: { date, amount_cents: cents, description: text },
      created_at: at(date),
      ...columns,
    };
    transactions.push(row);
    return row;
  }
  const transfer = { spending_type: "transfer" };

  // Income, bills and everyday spending
  const payday = day(-3 - ((weekday(day(-3)) + 2) % 7)); // a recent Friday; paychecks land every second week
  const paychecks = [];
  for (const d of days) {
    const fortnight = Math.round((Date.parse(d) - Date.parse(payday)) / 864e5);
    if (fortnight % 14 === 0) {
      paychecks.push(
        add(d, "checking", 2684_52, "BRIGHTLINE STUDIO PAYROLL", "Personal Income:Paycheck", {
          spending_type: "income",
        }),
      );
      add(
        d,
        "retirement",
        310_00,
        "DEPOSIT EMPLOYEE CONTRIBUTION",
        "Transfer:Investments",
        transfer,
      );
      add(d, "retirement", 155_00, "DEPOSIT EMPLOYER MATCH", "Transfer:Investments", transfer);
    }
    const dom = dayOfMonth(d);
    for (const [text, category, key, billDay, cents] of MONTHLY_BILLS) {
      if (dom === billDay) add(d, key, -cents, text, category);
    }
    if (dom === 18) {
      const winter = Math.cos(((Number(d.slice(5, 7)) - 1) / 12) * 2 * Math.PI); // 1 in January
      add(
        d,
        "checking",
        -Math.round((74 + 31 * winter + 9 * random()) * 100),
        "PACIFIC POWER BILLPAY",
        "Utilities:Electricity",
      );
    }
    if (dom === 15) {
      add(d, "checking", -1800_00, "HARBOR BROKERAGE ACH", "Transfer:Investments", transfer);
      add(d, "brokerage", 1800_00, "ACH DEPOSIT FROM CHECKING", "Transfer:Investments", transfer);
    }
    for (const s of SUBSCRIPTIONS) {
      const cancelled = s.cancelled && d > day(s.cancelled);
      const due =
        s.interval === "monthly" ? dom === s.day : d === day(s.offset) || d === day(s.offset - 365);
      if (due && !cancelled) add(d, "cash", -s.cents, s.text, "Subscriptions");
    }
    const busy = [0, 5, 6].includes(weekday(d)) ? 1.35 : 0.86;
    for (const [text, category, key, monthly, low, high] of HABITS) {
      if (random() < (monthly / 30.4) * busy) add(d, key, -price(low, high), text, category);
    }
    if (dom === 24) add(d, "cash", -price(96, 178), "COSTCO WHSE #0009", "Food & Dining:Groceries");
  }

  // One dinner with everything that can happen to it: a friend's share, their repayment, a card credit.
  const dinner = add(day(-24), "dining", -100_00, "TST* LITTLE FERN", "Food & Dining:Restaurants", {
    key: "dinner",
    note: "Dinner with Maya",
  });
  const dinnerPaid = add(
    day(-22),
    "checking",
    40_00,
    "ZELLE FROM MAYA CHEN",
    "Food & Dining:Restaurants",
    { key: "dinner repaid" },
  );
  const diningCredit = (d, purchase, key) =>
    add(d, "dining", 10_00, "TABLE REWARDS DINING CREDIT", purchase.category, {
      key,
      refund_of: purchase.id,
      refund_kind: "credit",
    });
  const diningCredits = [diningCredit(day(-23), dinner, "dinner credit")];
  for (
    let month = firstOfMonth(end, -9);
    month < firstOfMonth(dinner.date);
    month = firstOfMonth(month, 1)
  ) {
    const purchase = transactions.find(
      (t) => t.date >= addDays(month, 6) && t.description === "SQ *NOODLE HOUSE",
    );
    if (purchase && purchase.date < addDays(firstOfMonth(month, 1), -2)) {
      diningCredits.push(
        diningCredit(addDays(purchase.date, 1), purchase, `dining credit ${month}`),
      );
    }
  }

  // A refund, a split purchase, a return still expected, and shared groceries
  const shirts = add(day(-40), "cash", -79_80, "UNIQLO #2201", "Shopping:Clothing", {
    key: "shirts",
  });
  add(day(-31), "cash", 39_90, "UNIQLO #2201", "Shopping:Clothing", {
    key: "shirts refund",
    refund_of: shirts.id,
    refund_kind: "refund",
    note: "Returned one, wrong size",
  });
  const bulk = add(day(-16), "cash", -186_42, "COSTCO WHSE #0009", "Food & Dining:Groceries", {
    key: "bulk run",
    note: "Groceries and storage bins",
  });
  const jacket = add(day(-12), "travel", -128_00, "REI #172", "Shopping:Clothing", {
    key: "jacket",
    note: "Rain jacket, sent back",
  });
  const party = add(day(-9), "cash", -86_40, "TRADER JOE S #153", "Food & Dining:Groceries", {
    key: "party",
    note: "Food for game night",
  });

  // A tip changed this charge between its authorization and the posted amount.
  const tipped = add(day(-6), "dining", -62_40, "TST* OAK & EMBER", "Food & Dining:Restaurants", {
    key: "tipped",
    matched_at: at(day(-5)),
    created_at: at(day(-7)),
  });

  // A work conference, paid back with a paycheck
  const conference = add(
    day(-172),
    "travel",
    -249_00,
    "DESIGN FORUM REGISTRATION",
    "Work Expenses",
    { key: "conference", note: "Work pays this back" },
  );
  const austin = add(day(-170), "travel", -238_60, "ALASKA AIR 0272145", "Work Expenses", {
    key: "austin flight",
    note: "Austin for Design Forum",
  });
  const reimbursed = paychecks.find((p) => p.date > day(-160));
  reimbursed.amount_cents += 487_60;
  reimbursed.bank_observed.amount_cents = reimbursed.amount_cents;
  reimbursed.note = "Includes the Design Forum expenses";

  // Trips
  const denverFlight = add(day(-291), "travel", -217_40, "UNITED 01623847", "Travel:Flights", {
    key: "denver flight",
  });
  const denverHotel = add(day(-259), "travel", -342_18, "ALPINE HOUSE HOTEL", "Travel:Lodging", {
    key: "denver hotel",
  });
  const travelCredit = add(day(-257), "travel", 100_00, "ANNUAL TRAVEL CREDIT", "Travel:Lodging", {
    key: "travel credit",
    refund_of: denverHotel.id,
    refund_kind: "credit",
  });
  const denverMeals = [
    add(day(-261), "dining", -48_75, "TST* BLUE SPRUCE GRILL", "Travel:Meals", {
      key: "denver meal 1",
    }),
    add(day(-260), "dining", -36_20, "SQ *RAIL YARD TACOS", "Travel:Meals", {
      key: "denver meal 2",
    }),
  ];
  const sanDiego = add(day(-131), "travel", -186_40, "ALASKA AIR 0277390", "Travel:Flights", {
    key: "san diego flight",
    note: "Cancelled, kept as airline credit",
  });
  const chicagoFlight = add(day(-96), "travel", -94_20, "ALASKA AIR 0281164", "Travel:Flights", {
    key: "chicago flight",
    note: "After $120 of airline credit",
  });
  const chicagoHotel = add(day(-74), "travel", -612_30, "LAKEVIEW INN CHICAGO", "Travel:Lodging", {
    key: "chicago hotel",
    note: "Three of us, split evenly",
  });
  const chicagoMeals = [
    add(day(-76), "dining", -71_50, "TST* DEEP DISH & CO", "Travel:Meals", {
      key: "chicago meal 1",
    }),
    add(day(-75), "dining", -28_40, "SQ *RIVERWALK CAFE", "Travel:Meals", {
      key: "chicago meal 2",
    }),
  ];
  const architecture = add(
    day(-75),
    "travel",
    -54_00,
    "RIVER ARCHITECTURE TOURS",
    "Travel:Activities",
    { key: "chicago tour" },
  );
  const theoPaid = add(
    day(-70),
    "checking",
    150_00,
    "VENMO CASHOUT THEO BROOKS",
    "Travel:Lodging",
    { key: "theo repaid" },
  );
  const tokyoFees = add(day(-34), "travel", -61_70, "ALASKA AIR 0290418", "Travel:Flights", {
    key: "tokyo flight",
    note: "Taxes on award tickets",
  });
  const tokyoHotel = add(day(-29), "travel", -438_00, "SAKURA STAY TOKYO", "Travel:Lodging", {
    key: "tokyo hotel",
    note: "Deposit, rest due at check-in",
  });

  // Yearly fee, a tax refund, and five rows that still need a category
  for (const offset of [-90, -455])
    add(day(offset), "travel", -95_00, "ANNUAL MEMBERSHIP FEE", "Credit Card Annual Fee");
  const taxDay = days.find((d) => d.endsWith("-04-08"));
  if (taxDay)
    add(taxDay, "checking", 412_00, "IRS TREAS 310 TAX REF", "Personal Income:Tax Refund", {
      spending_type: "income",
    });
  add(day(-2), "cash", -18_50, "SQ *RIVER MARKET STALL", null);
  add(day(-3), "travel", -42_00, "PAYPAL *STUDIONORTH", null);
  add(day(-5), "cash", -12_75, "CORNER NEWS & GIFTS", null);
  add(day(-8), "checking", -60_00, "CHECK 1043", null);
  add(day(-10), "checking", 35_00, "MOBILE DEPOSIT", null);
  add(end, "dining", -6_85, "SQ *COPPER KETTLE COFFEE", "Food & Dining:Coffee", { pending: true });
  add(day(-1), "travel", -21_30, "UBER *TRIP", "Transportation:Rideshare", { pending: true });

  // Statements and the autopay that clears each one
  const statements = [];
  const payments = [];
  for (const card of CARDS) {
    let previous = addDays(start, -1);
    for (let month = start; ; month = firstOfMonth(month, 1)) {
      const closes = addDays(month, card.closes - 1);
      if (closes > last) break;
      const cycle = transactions.filter(
        (t) =>
          t.account_id === account(card.key) &&
          !t.pending &&
          t.date > previous &&
          t.date <= closes &&
          t.spending_type !== "transfer",
      );
      const balance = -cycle.reduce((sum, t) => sum + t.amount_cents, 0);
      previous = closes;
      if (balance <= 0) continue;
      const due = addDays(closes, 25);
      const name = `${card.key} ${closes}`;
      statements.push({
        id: id(`statement ${name}`),
        created_at: at(closes),
        account_id: account(card.key),
        closes_on: closes,
        due_on: due,
        balance_cents: balance,
        autopay: "full",
      });
      const payment = {
        statement_id: id(`statement ${name}`),
        amount_cents: balance,
        scheduled_on: due,
        scheduled: true,
        funding_account_id: account("checking"),
      };
      if (due >= end)
        payments.push({ id: id(`scheduled ${name}`), created_at: at(closes), ...payment });
      if (due > last) continue;
      const received = add(
        due,
        card.key,
        balance,
        "AUTOPAY PAYMENT - THANK YOU",
        "Transfer:Credit Card Payment",
        transfer,
      );
      const sent = add(
        due,
        "checking",
        -balance,
        `${ACCOUNTS.find((a) => a.key === card.key).org.toUpperCase()} CARD AUTOPAY`,
        "Transfer:Credit Card Payment",
        transfer,
      );
      payments.push({
        id: id(`payment ${name}`),
        created_at: at(due),
        ...payment,
        card_transaction_id: received.id,
        bank_transaction_id: sent.id,
      });
    }
  }
  transactions.sort((a, b) => a.date.localeCompare(b.date));

  // Daily balances. Investments also move with an invented market.
  const snapshots = [];
  const balances = Object.fromEntries(ACCOUNTS.map((a) => [a.key, a.opening]));
  const today = {};
  const byDay = Map.groupBy(
    transactions.filter((t) => !t.pending),
    (t) => t.date,
  );
  for (const d of days) {
    const open = ![0, 6].includes(weekday(d));
    const market = open ? 0.00042 + (random() + random() + random() - 1.5) * 0.0105 : 0;
    for (const a of ACCOUNTS) {
      const moved = (byDay.get(d) ?? [])
        .filter((t) => t.account_id === account(a.key))
        .reduce((sum, t) => sum + t.amount_cents, 0);
      const growth =
        a.kind === "investment"
          ? Math.round(balances[a.key] * market * (a.key === "retirement" ? 0.85 : 1))
          : 0;
      balances[a.key] += growth + moved;
      if (d === end) today[a.key] = balances[a.key];
      snapshots.push({
        id: id(`snapshot ${a.key} ${d}`),
        account_id: account(a.key),
        date: d,
        value_cents: balances[a.key],
        fetched_at: at(d),
      });
    }
  }
  const openings = ACCOUNTS.filter((a) => a.opening && a.kind !== "investment").map((a) => ({
    ...transactions[0],
    id: id(`opening ${a.key}`),
    account_id: account(a.key),
    date: addDays(start, -1),
    amount_cents: a.opening,
    memo: "Opening balance",
    description: null,
    category: "Transfer:Opening Balance",
    spending_type: "transfer",
    note: null,
    source: "manual",
    source_id: null,
    bank_observed: null,
    created_at: at(start),
  }));

  // Positions add up to today's balance; the last one in each account takes the remainder.
  const holding = (accountKey, symbol, description, share, unit, gain) => ({
    accountKey,
    symbol,
    description,
    share,
    unit,
    gain,
  });
  const holdings = [
    holding("brokerage", "VTI", "Vanguard Total Stock Market ETF", 0.58, 291.4, 0.19),
    holding("brokerage", "VXUS", "Vanguard Total International Stock ETF", 0.24, 66.85, 0.11),
    holding("brokerage", "BND", "Vanguard Total Bond Market ETF", null, 73.2, 0.02),
    holding("retirement", "", "Target Retirement 2055 Fund", null, 58.17, 0.21),
  ].map((h, index, list) => {
    const taken = list
      .filter((x) => x.accountKey === h.accountKey && x.share)
      .reduce((sum, x) => sum + Math.round(today[h.accountKey] * x.share), 0);
    const value = h.share ? Math.round(today[h.accountKey] * h.share) : today[h.accountKey] - taken;
    return {
      id: id(`holding ${index}`),
      account_id: account(h.accountKey),
      symbol: h.symbol,
      description: h.description,
      shares: Number((value / 100 / h.unit).toFixed(4)),
      cost_basis_cents: Math.round(value / (1 + h.gain)),
      market_value_cents: value,
      source: "simplefin",
      source_id: `demo-holding-${index}`,
      updated_at: at(end),
      created_at: at(start),
    };
  });

  // People
  const people = ["Maya Chen", "Theo Brooks", "Priya Nair"].map((name) => ({
    id: id(`person ${name}`),
    name,
    created_at: at(start),
  }));
  const [maya, theo, priya] = people.map((p) => p.id);
  const iou = (key, person_id, amount_cents, date, memo, extra = {}) => ({
    id: id(`iou ${key}`),
    person_id,
    amount_cents,
    date,
    memo,
    transaction_id: null,
    payment_id: null,
    cash: false,
    created_at: at(date),
    ...extra,
  });
  const ious = [
    iou("dinner", maya, 40_00, dinner.date, "Dinner", { transaction_id: dinner.id }),
    iou("dinner repaid", maya, -40_00, dinnerPaid.date, "Paid back: dinner", {
      transaction_id: dinner.id,
      payment_id: dinnerPaid.id,
    }),
    iou("party", maya, 43_20, party.date, "Half of game night food", { transaction_id: party.id }),
    iou("hotel theo", theo, 204_10, chicagoHotel.date, "Chicago hotel", {
      transaction_id: chicagoHotel.id,
    }),
    iou("hotel theo repaid", theo, -150_00, theoPaid.date, "Paid back: Chicago hotel", {
      transaction_id: chicagoHotel.id,
      payment_id: theoPaid.id,
    }),
    iou("hotel priya", priya, 204_10, chicagoHotel.date, "Chicago hotel", {
      transaction_id: chicagoHotel.id,
    }),
    iou("hotel priya repaid", priya, -204_10, day(-72), "Paid back in cash", {
      transaction_id: chicagoHotel.id,
      cash: true,
    }),
    iou("tickets", priya, -36_50, day(-14), "Concert ticket she bought"),
  ];

  // Trips, flights and stored credits
  const trips = [
    {
      key: "denver",
      name: "Denver weekend",
      destination: "Denver",
      from: -262,
      to: -259,
      paid: [denverHotel, ...denverMeals],
    },
    {
      key: "chicago",
      name: "Chicago with friends",
      destination: "Chicago",
      from: -77,
      to: -74,
      paid: [chicagoHotel, ...chicagoMeals, architecture],
    },
    {
      key: "tokyo",
      name: "Tokyo",
      destination: "Tokyo",
      from: 58,
      to: 67,
      paid: [tokyoHotel],
      memo: "Rail pass from day three",
    },
  ].map((t) => ({
    id: id(`trip ${t.key}`),
    name: t.name,
    destination: t.destination,
    starts_on: day(t.from),
    ends_on: day(t.to),
    memo: t.memo ?? "",
    transaction_ids: t.paid.map((p) => p.id),
    created_at: at(day(Math.min(t.from, 0) - 40)),
  }));
  const [denver, chicago, tokyo] = trips.map((t) => t.id);
  const flight = (key, offset, route, airlines, extra) => ({
    id: id(`flight ${key}`),
    date: day(offset),
    status: "flown",
    route,
    airlines,
    refs: "",
    program: "",
    points: null,
    cash_cents: 0,
    refunded_cents: 0,
    credits_used: "",
    passengers: "Me",
    memo: "",
    cabin: "economy",
    fare_cents: null,
    trip_id: null,
    transaction_ids: [],
    verified: true,
    created_at: at(day(offset < 0 ? offset - 30 : -34)),
    ...extra,
  });
  const flights = [
    flight("denver", -262, "PDX-DEN-PDX", "United", {
      refs: "KX7P2M",
      cash_cents: 217_40,
      fare_cents: 217_40,
      trip_id: denver,
      transaction_ids: [denverFlight.id],
    }),
    flight("austin", -166, "PDX-AUS-PDX", "Alaska Airlines", {
      refs: "HTRQ4W",
      cash_cents: 238_60,
      fare_cents: 238_60,
      my_cost_cents: 0,
      transaction_ids: [austin.id],
      memo: "Work paid this back",
    }),
    flight("san diego", -118, "PDX-SAN-PDX", "Alaska Airlines", {
      refs: "ZWM3TD",
      status: "cancelled",
      cash_cents: 186_40,
      fare_cents: 186_40,
      transaction_ids: [sanDiego.id],
      memo: "Kept as airline credit",
    }),
    flight("chicago", -77, "PDX-ORD-PDX", "Alaska Airlines", {
      refs: "QBN8RL",
      cash_cents: 94_20,
      fare_cents: 214_20,
      credits_used: "$120 airline credit",
      trip_id: chicago,
      transaction_ids: [chicagoFlight.id],
    }),
    flight("tokyo out", 58, "PDX-NRT", "Alaska Airlines", {
      refs: "MDJ5VK",
      program: "Alaska Mileage Plan",
      points: 35000,
      cash_cents: 61_70,
      trip_id: tokyo,
      transaction_ids: [tokyoFees.id],
      cabin: "premium_economy",
    }),
    flight("tokyo back", 67, "NRT-PDX", "Alaska Airlines", {
      refs: "MDJ5VK",
      program: "Alaska Mileage Plan",
      points: 35000,
      trip_id: tokyo,
      transaction_ids: [tokyoFees.id],
      cabin: "premium_economy",
      verified: false,
    }),
  ];
  const item = (key, trip_id, kind, title, starts_on, extra = {}) => ({
    id: id(`item ${key}`),
    trip_id,
    kind,
    title,
    starts_on,
    start_time: null,
    ends_on: null,
    confirmation: "",
    address: "",
    memo: "",
    cash_cents: null,
    transaction_id: null,
    created_at: at(day(-100)),
    ...extra,
  });
  const tripItems = [
    item("denver hotel", denver, "hotel", "Alpine House Hotel", day(-262), {
      ends_on: day(-259),
      confirmation: "AH-50217",
      cash_cents: 342_18,
      transaction_id: denverHotel.id,
    }),
    item("denver walk", denver, "activity", "Red Rocks morning walk", day(-260), {
      start_time: "08:30",
    }),
    item("chicago hotel", chicago, "hotel", "Lakeview Inn", day(-77), {
      ends_on: day(-74),
      confirmation: "LV8841",
      cash_cents: 612_30,
      transaction_id: chicagoHotel.id,
    }),
    item("chicago tour", chicago, "activity", "Architecture river tour", day(-75), {
      start_time: "14:00",
      cash_cents: 54_00,
      transaction_id: architecture.id,
    }),
    item("tokyo hotel", tokyo, "hotel", "Sakura Stay", day(59), {
      ends_on: day(67),
      confirmation: "SS-20931",
      cash_cents: 438_00,
      transaction_id: tokyoHotel.id,
    }),
    item("tokyo train", tokyo, "train", "Day trip to Nikko", day(62), { start_time: "08:10" }),
    item("tokyo museum", tokyo, "activity", "Digital art museum", day(64), { start_time: "17:30" }),
  ];
  const credit = (key, issuer, type, kind, amount_cents, extra) => ({
    id: id(`credit ${key}`),
    issuer,
    type,
    kind,
    amount_cents,
    owner: "Me",
    document: "",
    cost_cents: null,
    issued_on: null,
    expires_on: null,
    expiry_status: "unknown",
    from_flight_id: null,
    card_id: null,
    memo: "",
    ...extra,
  });
  const credits = [
    credit("airline", "Alaska Airlines", "travel", "cancellation", 186_40, {
      issued_on: day(-120),
      expires_on: day(245),
      from_flight_id: id("flight san diego"),
      document: "WALLET-7781",
      memo: "From the cancelled San Diego trip",
      created_at: at(day(-120)),
    }),
    credit("outdoor", "REI", "gift_card", "gift", 75_00, {
      issued_on: day(-190),
      expiry_status: "no_expiration",
      memo: "Birthday gift",
      created_at: at(day(-190)),
    }),
    credit("returned", "Uniqlo", "store_credit", "return", 34_00, {
      issued_on: day(-58),
      expires_on: day(120),
      memo: "Return without a receipt",
      created_at: at(day(-58)),
    }),
    credit("rides", "Lyft", "promo", "promo", 15_00, {
      issued_on: day(-95),
      expires_on: day(-20),
      created_at: at(day(-95)),
    }),
  ];
  const creditUse = (key, credit_id, amount_cents, date, extra) => ({
    id: id(`credit use ${key}`),
    credit_id,
    amount_cents,
    used_on: date,
    memo: "",
    flight_id: null,
    trip_id: null,
    expense_category: null,
    created_at: at(date),
    ...extra,
  });
  const creditUses = [
    creditUse("chicago", credits[0].id, 120_00, day(-96), {
      flight_id: id("flight chicago"),
      trip_id: chicago,
      memo: "Chicago flight",
    }),
    creditUse("socks", credits[1].id, 48_30, day(-47), {
      expense_category: "Shopping:Clothing",
      memo: "Hiking socks and a water bottle",
    }),
  ];

  // Cards, their benefits, and what the bureaus saw
  const cards = CARDS.map((c) => {
    const opened = day(c.opened);
    return {
      id: id(`card ${c.key}`),
      name: ACCOUNTS.find((a) => a.key === c.key).name,
      account_id: account(c.key),
      annual_fee_cents: c.annual_fee_cents,
      color: c.color,
      open_date: opened,
      fee_date: c.annual_fee_cents ? day(-90) : null,
      bonus_points: c.bonus ?? null,
      bonus_program: c.program ?? "",
      bonus_on: c.bonus ? addDays(opened, 84) : null,
      created_at: at(start),
    };
  });
  const benefits = [
    {
      id: id("benefit travel"),
      card_id: id("card travel"),
      name: "Annual travel credit",
      amount_cents: 100_00,
      period: "annual",
      resets: "calendar",
      memo: "Hotels and flights",
      created_at: at(start),
    },
    {
      id: id("benefit dining"),
      card_id: id("card dining"),
      name: "Monthly dining credit",
      amount_cents: 10_00,
      period: "monthly",
      resets: "calendar",
      memo: "",
      created_at: at(start),
    },
    {
      id: id("benefit hotel"),
      card_id: id("card dining"),
      name: "Hotel credit",
      amount_cents: 50_00,
      period: "semiannual",
      resets: "calendar",
      memo: "Hyatt stays only",
      created_at: at(start),
    },
  ];
  const benefitUses = [
    { credit_id: benefits[0].id, row: travelCredit },
    ...diningCredits.map((row) => ({ credit_id: benefits[1].id, row })),
  ].map(({ credit_id, row }) => ({
    id: id(`use ${row.id}`),
    credit_id,
    date: row.date,
    amount_cents: row.amount_cents,
    transaction_id: row.id,
    created_at: row.created_at,
  }));
  const inquiries = [
    { bureau: "experian", card: "dining", date: day(-590) },
    { bureau: "transunion", card: "store", date: day(-300) },
    {
      bureau: "equifax",
      lender: "Rose City Auto Finance",
      date: day(-410),
      memo: "Compared a car loan, did not take it",
    },
  ].map((q, index) => ({
    id: id(`inquiry ${index}`),
    date: q.date,
    bureau: q.bureau,
    card_id: q.card ? id(`card ${q.card}`) : null,
    card_name: q.lender ?? ACCOUNTS.find((a) => a.key === q.card).name,
    memo: q.memo ?? "",
    created_at: at(start),
  }));
  const programs = [
    {
      id: id("program alaska"),
      name: "Alaska Mileage Plan",
      balance: 23480,
      balance_updated_at: at(day(-3)),
      expires_on: day(640),
      created_at: at(start),
    },
    {
      id: id("program hyatt"),
      name: "World of Hyatt",
      balance: 31450,
      balance_updated_at: at(day(-3)),
      expires_on: null,
      created_at: at(start),
    },
  ];

  // Bank sync: one good run each morning
  const syncDays = days.filter((d) => d >= day(-30));
  const syncRuns = syncDays.map((d) => {
    const inserted = (byDay.get(addDays(d, -1)) ?? []).length;
    const feed = ACCOUNTS.map((a) => ({
      id: `demo-${a.key}`,
      scope: "all",
      warnings: [],
      org: a.org,
      account_id: account(a.key),
      name: a.name,
      recent_ok: true,
      ok: true,
      error: null,
      inserted: 0,
      merged: 0,
    }));
    return {
      id: id(`run ${d}`),
      ok: true,
      recent_ok: true,
      inserted,
      merged: 0,
      error: null,
      feed_accounts: feed,
      full_feed_ids: feed.map((f) => f.id),
      created_at: at(d),
    };
  });
  const syncAttempts = syncDays.map((d) => ({
    id: id(`attempt ${d}`),
    trigger: "automatic",
    started_at: at(d, "13:16:48"),
    expires_at: at(d, "13:21:48"),
    finished_at: at(d),
    outcome: "completed",
  }));
  const coverage = ACCOUNTS.map((a) => ({
    account_id: account(a.key),
    requested_from: day(-5),
    requested_through: end,
    coverage_from: start,
    coverage_through: end,
    oldest_returned: start,
    checked_at: at(end),
    recent_from: start,
    recent_through: end,
    recent_success_at: at(end),
    recent_sweep_at: at(day(-3)),
  }));

  // Two deleted rows, restorable from the archive
  const duplicate = {
    ...transactions.findLast(
      (t) => t.date < day(-18) && t.description === "SQ *COPPER KETTLE COFFEE",
    ),
    id: id("duplicate"),
    source: "manual",
    source_id: null,
    bank_observed: null,
    note: "Entered twice",
  };
  const archive = [
    {
      id: id("archived transaction"),
      table_name: "transactions",
      row: { ...duplicate, stale: false, manual_date: null },
      archived_at: at(day(-17)),
      deleted_txid: null,
    },
    {
      id: id("archived subscription"),
      table_name: "subscriptions",
      archived_at: at(day(-55)),
      deleted_txid: null,
      row: {
        id: id("audiobooks"),
        name: "Audiobooks",
        amount_cents: 14_95,
        interval: "monthly",
        match: "audiobooks",
        cancelled_on: day(-55),
        created_at: at(start),
      },
    },
  ];

  return {
    accounts: ACCOUNTS.map((a) => ({
      id: account(a.key),
      name: a.name,
      kind: a.kind,
      last4: a.last4,
      simplefin_id: `demo-${a.key}`,
      sync_start: start,
      include_pending: a.kind === "credit",
      balance_cents: today[a.key],
      balance_at: at(end),
      created_at: at(start),
    })),
    transactions: [...openings, ...transactions],
    transaction_allocations: [
      {
        id: id("split 1"),
        transaction_id: bulk.id,
        position: 0,
        category: "Food & Dining:Groceries",
        amount_cents: 121_30,
        description: "Groceries",
      },
      {
        id: id("split 2"),
        transaction_id: bulk.id,
        position: 1,
        category: "Home:Household",
        amount_cents: 65_12,
        description: "Storage bins",
      },
    ],
    investment_snapshots: snapshots,
    holdings,
    subscriptions: SUBSCRIPTIONS.map((s) => ({
      id: id(`subscription ${s.name}`),
      created_at: at(start),
      name: s.name,
      amount_cents: s.cents,
      interval: s.interval,
      match: s.match,
      cancelled_on: s.cancelled ? day(s.cancelled) : null,
    })),
    cards,
    card_credits: benefits,
    credit_uses: benefitUses,
    card_statements: statements,
    card_payments: payments,
    inquiries,
    points_programs: programs,
    trips,
    flights,
    trip_items: tripItems,
    travel_credits: credits,
    travel_credit_uses: creditUses,
    people,
    ious,
    reimbursement_links: [conference, austin].map((p) => ({
      id: id(`reimbursement ${p.id}`),
      deposit_id: reimbursed.id,
      purchase_id: p.id,
      amount_cents: -p.amount_cents,
    })),
    followups: [
      {
        id: id("followup jacket"),
        created_at: at(day(-10)),
        purchase_id: jacket.id,
        expected_cents: 128_00,
        due_on: day(50),
        memo: "Return on its way back",
        refund_kind: "refund",
        closed: false,
      },
      {
        id: id("followup shirts"),
        created_at: at(day(-38)),
        purchase_id: shirts.id,
        expected_cents: 39_90,
        due_on: day(-20),
        memo: "",
        refund_kind: "refund",
        closed: true,
      },
    ],
    sync_runs: syncRuns,
    sync_attempts: syncAttempts,
    sync_coverage: coverage,
    sync_match_reviews: [
      {
        id: id("review tipped"),
        account_id: account("dining"),
        source_id: tipped.source_id,
        date: tipped.date,
        amount_cents: tipped.amount_cents,
        description: tipped.description,
        candidate_ids: [tipped.id],
        status: "matched",
        transaction_id: tipped.id,
        original: {
          source: "simplefin",
          source_id: "demo-hold",
          matched_at: null,
          pending: true,
          date: day(-7),
          amount_cents: -52_00,
        },
        created_at: at(day(-6)),
        resolved_at: at(day(-5)),
      },
    ],
    archive,
  };
}

const CASTS = {
  transactions: { tags: "::text[]" },
  trips: { transaction_ids: "::uuid[]" },
  flights: { transaction_ids: "::uuid[]" },
  sync_match_reviews: { candidate_ids: "::uuid[]" },
};

export function demoSeed(options) {
  const tables = Object.entries(demoData(options)).map(([table, rows]) =>
    insert(table, rows, CASTS[table]),
  );
  // Rows are complete as written, so the triggers that link and classify new ones stay off.
  return (
    ["begin;", "set local session_replication_role = replica;", ...tables, "commit;"].join("\n\n") +
    "\n"
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const index = process.argv.indexOf("--date");
  process.stdout.write(
    demoSeed({ date: index < 0 ? todayInLosAngeles() : process.argv[index + 1] }),
  );
}

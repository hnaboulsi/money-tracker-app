export async function seedVisualFixtures(sql) {
  const id = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  // Deterministic synthetic stress fixtures; IDs never overlap the base fixtures.
  for (let n = 0; n < 220; n++)
    await sql`insert into transactions(id,account_id,date,amount_cents,memo,category,note,spending_type,pending) values(${id(1000 + n)},${id((n % 2) + 1)},${`2026-${n < 100 ? "11" : n < 160 ? "10" : "09"}-${String((n % 27) + 1).padStart(2, "0")}`},${n % 17 === 0 ? 50000 : -(101 + n * 13)},${n === 0 ? "Synthetic unusually long merchant name for narrow screen layout validation repeated repeated repeated" : "Synthetic merchant " + n},${n % 5 === 0 ? null : ["Food", "Travel", "Shopping", "Transport", "Utilities", "Entertainment", "Education"][n % 7]},${n % 11 === 0 ? "Synthetic note with a very long reference " + "X".repeat(160) : ""},${n % 17 === 0 ? "income" : n % 19 === 0 ? "transfer" : "expense"},${n % 23 === 0}) on conflict do nothing`;
  for (let n = 0; n < 24; n++)
    await sql`insert into points_programs(id,name,balance) values(${id(2000 + n)},${"Synthetic Airline Program " + n + (n === 0 ? " " + "Long name ".repeat(7) : "")},${10000 + n}) on conflict do nothing`;
  for (let n = 0; n < 48; n++)
    await sql`insert into flights(id,date,route,airlines,program,points,cash_cents,status,needs_review,memo,refs) values(${id(2100 + n)},${n % 4 === 0 ? `2027-02-${String((n % 27) + 1).padStart(2, "0")}` : `${2024 + (n % 3)}-03-${String((n % 27) + 1).padStart(2, "0")}`},${n % 3 === 0 ? "DEN–ORD–BOS–DEN" : n % 3 === 1 ? "ZZZ–QXX" : "AUS–LHR–NRT"},'Synthetic Air','Test Miles',10000,560,${n % 4 === 2 ? "cancelled" : "flown"},${n % 4 === 3},${"Synthetic booking note " + n},${"SYNTHETIC-REF-" + "X".repeat(n % 5 === 0 ? 90 : 5)}) on conflict do nothing`;
  await sql`insert into accounts(id,name,kind) values(${id(3000)},'Synthetic empty savings account','savings') on conflict do nothing`;
  await sql`insert into accounts(id,name,kind) values(${id(3001)},'Synthetic other account','other') on conflict do nothing`;
  for (let n = 0; n < 12; n++)
    await sql`insert into holdings(id,account_id,symbol,description,shares,cost_basis_cents,market_value_cents) values(${id(3100 + n)},${id(3)},${"SYN" + n},${"Synthetic fund " + n},1.123456789,${n % 3 === 0 ? null : 10000},${9000 + n * 200}) on conflict do nothing`;
  for (let n = 0; n < 15; n++)
    await sql`insert into investment_snapshots(account_id,date,value_cents,fetched_at,source) values(${id(3)},${`2026-${String((n % 10) + 1).padStart(2, "0")}-${n < 10 ? "01" : "15"}`},${100000 + n * 1000},'2026-11-15T12:00:00Z',${n % 4 === 0 ? "statement" : "simplefin"}) on conflict do nothing`;
  for (let n = 0; n < 14; n++)
    await sql`insert into trip_items(id,trip_id,kind,title,starts_on,cash_cents,memo) values(${id(3200 + n)},${id(70)},${n % 2 ? "activity" : "hotel"},${"Synthetic itinerary item " + n},'2027-01-14',1000,'Synthetic item notes') on conflict do nothing`;
  await sql`insert into transactions(id,account_id,date,amount_cents,memo,category) values(${id(4000)},${id(2)},'2026-11-02',-100000,'Synthetic fully refunded purchase','Shopping'),(${id(4001)},${id(2)},'2026-11-03',-20000,'Synthetic partially refunded purchase','Shopping') on conflict do nothing`;
  await sql`insert into transactions(id,account_id,date,amount_cents,memo,refund_of) values(${id(4002)},${id(2)},'2026-12-01',100000,'Synthetic cross-month full refund',${id(4000)}),(${id(4003)},${id(2)},'2026-11-12',5000,'Synthetic partial receipt',${id(4001)}) on conflict do nothing`;
  await sql`delete from transactions where id in (select id from transactions where memo like 'Synthetic merchant %' and date<'2026-10-01' order by id limit 30)`;
}

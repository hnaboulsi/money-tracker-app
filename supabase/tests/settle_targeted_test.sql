\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  a uuid;
  snack uuid;
  dinner uuid;
  tickets uuid;
  brunch uuid;
  pay uuid;
  pid uuid;
  err text;
begin
  insert into accounts (name, kind) values ('Targeted fixture', 'checking') returning id into a;
  insert into transactions (account_id, date, amount_cents, memo, category, source)
    values (a, '2026-10-01', -10000, 'Dinner', 'Food', 'manual')
    returning id into dinner;
  insert into transactions (account_id, date, amount_cents, memo, category, source)
    values (a, '2026-10-02', -4000, 'Tickets', 'Fun', 'manual')
    returning id into tickets;
  insert into transactions (account_id, date, amount_cents, memo, category, source)
    values (a, '2026-10-03', -6000, 'Brunch', 'Food', 'manual')
    returning id into brunch;
  insert into transactions (account_id, date, amount_cents, memo, source)
    values (a, '2026-10-06', 2500, 'ZELLE FROM NINA', 'simplefin')
    returning id into pay;
  insert into people (name) values ('Targeted Nina') returning id into pid;
  insert into ious (person_id, amount_cents, date, memo, transaction_id)
    values
      (pid, 5000, '2026-10-01', 'Dinner', dinner),
      (pid, 2000, '2026-10-02', 'Tickets', tickets),
      (pid, 3000, '2026-10-03', 'Brunch', brunch);

  -- a bank payment applied only to the selected purchase, partially, with a note; not settled
  perform settle_person(
    pid, '2026-10-07', pay, 10000, array[tickets, brunch], 1500, 'Venmo for tickets'
  );
  assert(
    select repaid_cents = 1500 and status = 'partial'
    from iou_status
    where person_id = pid and purchase_id = tickets
  ),
    'partial repayment not on the first selected purchase';
  assert(select repaid_cents = 0 from iou_status where person_id = pid and purchase_id = dinner),
    'unselected purchase was touched';
  assert(
    select count(*) = 1 and min(memo) = 'Venmo for tickets' and min(date) = '2026-10-06'
    from ious
    where payment_id = pay
  ),
    'memo or payment date not used';
  assert(select balance_cents = 8500 and settled_at is null from person_balances where id = pid),
    'partial payment marked settled';

  -- the rest of the payment is capped at what is left of it
  begin
    perform settle_person(pid, '2026-10-07', pay, null, array[dinner], 1500);
    err := null;
  exception
    when others then
      err := sqlerrm;
  end;
  assert err like '%has only%', 'payment used beyond what is left';

  -- cash over two purchases, oldest first, default amount = what is open on them
  perform settle_person(pid, '2026-10-08', null, null, array[tickets, brunch], null, null, true);
  assert(select status = 'paid' from iou_status where person_id = pid and purchase_id = tickets)
    and (select status = 'paid' from iou_status where person_id = pid and purchase_id = brunch),
      'cash did not cover the selection';
  assert(
    select bool_and(cash) and min(memo) = 'Paid back in cash'
    from ious
    where person_id = pid and date = '2026-10-08'
  ),
    'cash rows not marked cash';

  -- forgiving the last purchase brings the balance to 0, which settles
  perform settle_person(pid, '2026-10-09', null, null, array[dinner]);
  assert(select balance_cents = 0 and settled_at is not null from person_balances where id = pid),
    'zero balance not settled';
  assert(
    select min(memo) = 'Settled up' and bool_and(not cash)
    from ious
    where person_id = pid and date = '2026-10-09'
  ),
    'forgiveness recorded as cash';

  -- amount beyond what is open on the selection is refused
  insert into transactions (account_id, date, amount_cents, memo, category, source)
    values (a, '2026-10-10', -2000, 'Snack', 'Food', 'manual')
    returning id into snack;
  insert into ious (person_id, amount_cents, date, memo, transaction_id)
    values (pid, 1000, '2026-10-10', 'Snack', snack);
  begin
    perform settle_person(pid, '2026-10-11', null, null, array[snack], 5000);
    err := null;
  exception
    when others then
      err := sqlerrm;
  end;
  assert err like 'Amount must be%', 'over-large amount accepted';
end
$$;
rollback;
\echo settle targeted payments passed

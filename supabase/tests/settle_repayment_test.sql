\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  a uuid;
  buy uuid;
  buy2 uuid;
  tiny uuid;
  pay uuid;
  pid uuid;
  buy3 uuid;
  buy4 uuid;
  inc uuid;
  err text;
begin
  insert into accounts (name, kind) values ('Settle fixture', 'checking') returning id into a;
  insert into transactions (account_id, date, amount_cents, memo, category, source)
    values (a, '2026-10-01', -10000, 'Dinner', 'Food', 'manual')
    returning id into buy;
  insert into transactions (account_id, date, amount_cents, memo, category, source)
    values (a, '2026-10-02', -4000, 'Tickets', 'Fun', 'manual')
    returning id into buy2;
  insert into transactions (account_id, date, amount_cents, memo, source)
    values (a, '2026-10-05', 100, 'ZELLE FROM MAYA', 'simplefin')
    returning id into tiny;
  insert into transactions (account_id, date, amount_cents, memo, source)
    values (a, '2026-10-06', 6000, 'ZELLE FROM MAYA', 'simplefin')
    returning id into pay;
  insert into transactions (account_id, date, amount_cents, memo, category, source)
    values (a, '2026-10-08', -6000, 'Brunch', 'Food', 'manual')
    returning id into buy3;
  insert into transactions (account_id, date, amount_cents, memo, category, source)
    values (a, '2026-10-10', -8000, 'Concert', 'Fun', 'manual')
    returning id into buy4;
  insert into people (name) values ('Settle Maya') returning id into pid;
  insert into ious (person_id, amount_cents, date, memo, transaction_id)
    values (pid, 5000, '2026-10-01', 'Dinner', buy), (pid, 2000, '2026-10-02', 'Tickets', buy2);

  -- a $1 payment settles $70; $1 is a real repayment of the oldest purchase, the rest is forgiven
  perform settle_person(pid, '2026-10-07', tiny, 7000);
  assert(select balance_cents = 0 from person_balances where id = pid), 'settle left a balance';
  assert(
    select repaid_cents = 100 and status = 'paid'
    from iou_status
    where person_id = pid and purchase_id = buy
  ),
    'repayment not recorded on purchase';
  assert(
    select sum(spent_cents) = 9900
    from spending_entries
    where category = 'Food' and (id = buy or refund_of = buy)
  ),
    'repayment did not lower spending';
  assert not exists(select 1 from spending_entries where id = tiny and refund_of is null),
    'repayment counted on its own';
  begin
    update transactions set refund_of = buy, refund_kind = 'refund' where id = tiny;
    err := null;
  exception
    when others then
      err := sqlerrm;
  end;
  assert err like '%repays IOUs%', 'payment linked as refund too';
  assert(
    select -sum(amount_cents) = 4900 from ious where transaction_id = buy and memo = 'Settled up'
  ),
    'forgiveness not tied to the purchase';

  -- a payment covering the debt is spread over purchases oldest first, nothing forgiven
  insert into ious (person_id, amount_cents, date, memo, transaction_id)
    values (pid, 3000, '2026-10-08', 'Brunch', buy3);
  perform settle_person(pid, '2026-10-09', pay, 3000);
  assert(
    select count(*) = 0
    from ious
    where person_id = pid and memo = 'Settled up' and date = '2026-10-09'
  ),
    'covered debt was forgiven';
  assert(select status = 'paid' from iou_status where person_id = pid and purchase_id = buy),
    'forgiven purchase reopened';
  assert(
    select repaid_cents = 3000 and status = 'paid'
    from iou_status
    where person_id = pid and purchase_id = buy3
  );

  -- what is left of the payment can settle again, but never more than it holds
  insert into ious (person_id, amount_cents, date, memo, transaction_id)
    values (pid, 4000, '2026-10-10', 'Concert', buy4);
  perform settle_person(pid, '2026-10-11', pay, 4000);
  assert(select -sum(amount_cents) = 6000 from ious where payment_id = pay), 'payment over-used';
  assert(select repaid_cents = 3000 from iou_status where person_id = pid and purchase_id = buy4),
    'second settle used more than was left';
  assert(select balance_cents = 0 from person_balances where id = pid);

  -- wrong-direction or pending money is refused
  insert into ious (person_id, amount_cents, date, memo, transaction_id)
    values (pid, 500, '2026-10-12', 'Snack', null);
  begin
    perform settle_person(pid, '2026-10-12', buy, 500);
    err := null;
  exception
    when others then
      err := sqlerrm;
  end;
  assert err like '%right way%', 'outgoing money settled a debt owed to the owner';

  -- Uncategorized follows the row itself: unlinking or removing a repayment puts uncategorized money back, a category keeps it out
  insert into transactions (account_id, date, amount_cents, memo, source)
    values (a, '2026-10-12', 700, 'Store credit', 'simplefin')
    returning id into inc;
  assert exists(select 1 from uncategorized_transactions where id = inc),
    'uncategorized money in missing';
  update transactions set refund_of = buy, refund_kind = 'refund' where id = inc;
  assert not exists(select 1 from uncategorized_transactions where id = inc),
    'linked refund still uncategorized';
  update transactions set refund_of = null, refund_kind = null where id = inc;
  assert exists(select 1 from uncategorized_transactions where id = inc),
    'unlinked refund left Uncategorized';
  update transactions set category = 'Shopping' where id = inc;
  assert not exists(select 1 from uncategorized_transactions where id = inc),
    'categorized money in still uncategorized';
  delete from ious where payment_id = tiny;
  assert exists(select 1 from uncategorized_transactions where id = tiny),
    'removed repayment left payment out of Uncategorized';
end
$$;
rollback;
\echo 'settle-up repayment tests passed'

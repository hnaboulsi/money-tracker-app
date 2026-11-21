\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  a uuid;
  p uuid;
  pay uuid;
  who uuid;
  moved uuid;
  refund uuid;
begin
  insert into accounts (name, kind) values ('Split spending account', 'checking') returning id into a;
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (a, '2026-09-10', -10000, 'Split fixture', 'Shopping')
    returning id into p;
  perform set_transaction_splits(
    p,
    '[{"category":"Transfer","amount_cents":4000},{"category":"Gift","amount_cents":2300},{"category":"Clothing","amount_cents":3700}]',
    '[]',
    -10000
  );
  assert(
    select sum(spent_cents) = 6000 from spending_entries where entry_id is not null and (id = p)
  ),
    'purchase spending';
  insert into people (name) values ('Split spending friend') returning id into who;
  insert into ious (person_id, transaction_id, date, amount_cents)
    values (who, p, '2026-09-10', 5900);
  insert into transactions (account_id, date, amount_cents, memo)
    values (a, '2026-09-13', 5900, 'ZELLE FROM FRIEND')
    returning id into pay;
  insert into ious (person_id, transaction_id, payment_id, date, amount_cents)
    values (who, p, pay, '2026-09-13', -5900);
  assert(
    select sum(spent_cents) = 100 from spending_entries where category in ('Gift', 'Clothing')
  ),
    'repayment spread over spending slices only';
  insert into transactions (account_id, date, amount_cents, memo, category, refund_of, refund_kind)
    values (a, '2026-09-14', 10000, 'Full refund', 'Shopping', p, 'refund')
    returning id into refund;
  assert(
    select sum(spent_cents) = -5900 from spending_entries where category in ('Gift', 'Clothing')
  ),
    'a full refund still nets the purchase to zero before repayment';
  delete from transactions where id = refund;
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (a, '2026-09-10', -50000, 'To savings', 'Transfer:Savings')
    returning id into moved;
  assert not exists(select 1 from spending_entries where id = moved),
    'Transfer subcategory counted as spending';
end
$$;
rollback;
\echo 'split spending tests passed'

\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('2a000000-0000-4000-8000-000000000001', 'Uncategorized fixture', 'checking');
insert into transactions (id, account_id, date, amount_cents, memo, category, source)
  values
    (
      '2b000000-0000-4000-8000-000000000001', '2a000000-0000-4000-8000-000000000001', '2026-10-01',
      -100, 'No category', null, 'simplefin'
    ),
    (
      '2b000000-0000-4000-8000-000000000002', '2a000000-0000-4000-8000-000000000001', '2026-10-01',
      -200, 'Has category', 'Food', 'simplefin'
    ),
    (
      '2b000000-0000-4000-8000-000000000003', '2a000000-0000-4000-8000-000000000001', '2026-10-01',
      500, 'Money in', null, 'simplefin'
    );
do $$
begin
  assert(
    select count(*)
    from uncategorized_transactions
    where account_id = '2a000000-0000-4000-8000-000000000001'
  ) = 2;
  assert exists(select 1 from uncategorized_transactions where memo = 'Money in');
  update transactions set category = 'Food' where id = '2b000000-0000-4000-8000-000000000001';
  assert(
    select count(*)
    from uncategorized_transactions
    where account_id = '2a000000-0000-4000-8000-000000000001'
  ) = 1,
    'categorizing did not remove it';
  assert exists(select 1 from pg_indexes where indexname = 'transactions_refund_of');
end
$$;
rollback;

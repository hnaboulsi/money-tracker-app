\set ON_ERROR_STOP on
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('bd000000-0000-4000-8000-000000000001', 'Concurrent undo', 'checking');
insert into transactions (id, account_id, date, amount_cents, memo, category, source)
  values (
    'bd000000-0000-4000-8000-000000000002', 'bd000000-0000-4000-8000-000000000001', '2026-10-01',
    -100, 'Undo', 'Food', 'simplefin'
  );
select edit_transactions_now('[{"id":"bd000000-0000-4000-8000-000000000002","category":"Travel"}]');

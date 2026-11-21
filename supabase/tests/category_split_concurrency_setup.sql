set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('a5000000-0000-4000-8000-000000000001', 'Split concurrency fixture', 'checking');
insert into transactions (id, account_id, date, amount_cents, memo, category, source)
  values (
    'a5000000-0000-4000-8000-000000000002', 'a5000000-0000-4000-8000-000000000001', '2026-10-01',
    -10000, 'Concurrent split', 'Shopping', 'manual'
  );

\set ON_ERROR_STOP on
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('f1000000-0000-4000-8000-000000000001', 'Concurrent repayments', 'checking');
insert into transactions (id, account_id, date, amount_cents, memo, source)
  values
    (
      'f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', '2026-10-01',
      -10000, 'Purchase', 'manual'
    ),
    (
      'f2000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001', '2026-10-02',
      10000, 'Payment', 'manual'
    );
insert into people (id, name) values ('f3000000-0000-4000-8000-000000000001', 'Concurrent person');
insert into ious (person_id, transaction_id, amount_cents, date)
  values (
    'f3000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001', 10000,
    '2026-10-01'
  );

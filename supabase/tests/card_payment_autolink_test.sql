\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values
    ('c1000000-0000-4000-8000-000000000001', 'Autopay card', 'credit'),
    ('c1000000-0000-4000-8000-000000000002', 'Partial card', 'credit'),
    ('c1000000-0000-4000-8000-000000000003', 'Two open cycles', 'credit');

-- Statement saved, AutoPay plan saved, then the payment synced. It must attach to the plan.
insert into card_statements (id, account_id, closes_on, due_on, balance_cents, autopay)
  values (
    'c2000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', '2026-10-06',
    '2026-11-01', 12000, 'full'
  );
insert into card_payments (id, statement_id, amount_cents, scheduled_on, scheduled)
  values (
    'c3000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001', 12000,
    '2026-11-01', true
  );
insert into transactions (id, account_id, date, amount_cents, memo, description)
  values (
    'c4000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', '2026-10-08',
    12000, 'Payment Thank You - Web', 'Payment Thank You - Web'
  );
do $$
begin
  assert(
    select card_transaction_id = 'c4000000-0000-4000-8000-000000000001'
    from card_payments
    where id = 'c3000000-0000-4000-8000-000000000001'
  ),
    'payment not attached to the open plan';
  assert(
    select paid_cents = 12000 and scheduled_cents = 0
    from card_statement_status
    where id = 'c2000000-0000-4000-8000-000000000001'
  ),
    'statement still scheduled after payment posted';
  assert(
    select count(*) = 1
    from card_payments
    where statement_id = 'c2000000-0000-4000-8000-000000000001'
  ),
    'duplicate payment row';
end
$$;

-- A partial payment leaves the rest of the plan open; a second payment adds up to the balance.
insert into card_statements (id, account_id, closes_on, due_on, balance_cents)
  values (
    'c2000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000002', '2026-09-20',
    '2026-10-15', 15000
  );
insert into card_payments (id, statement_id, amount_cents, scheduled_on, scheduled)
  values (
    'c3000000-0000-4000-8000-000000000002', 'c2000000-0000-4000-8000-000000000002', 15000,
    '2026-10-12', true
  );
insert into transactions (id, account_id, date, amount_cents, memo, description)
  values (
    'c4000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000002', '2026-09-25',
    5000, 'Payment Thank You - Web', 'Payment Thank You - Web'
  );
do $$
begin
  assert(
    select paid_cents = 5000 and scheduled_cents = 10000
    from card_statement_status
    where id = 'c2000000-0000-4000-8000-000000000002'
  ),
    'partial payment not counted as partial';
end
$$;
insert into transactions (id, account_id, date, amount_cents, memo, description)
  values (
    'c4000000-0000-4000-8000-000000000003', 'c1000000-0000-4000-8000-000000000002', '2026-09-27',
    10000, 'Payment Thank You - Web', 'Payment Thank You - Web'
  );
do $$
begin
  assert(
    select paid_cents = 15000 and scheduled_cents = 0
    from card_statement_status
    where id = 'c2000000-0000-4000-8000-000000000002'
  ),
    'second payment did not add up';
end
$$;

-- Two open statements could both take the payment: leave it unlinked, from sync and from statement save.
insert into card_statements (account_id, closes_on, due_on, balance_cents)
  values
    ('c1000000-0000-4000-8000-000000000003', '2026-08-12', '2026-09-06', 2500),
    ('c1000000-0000-4000-8000-000000000003', '2026-09-12', '2026-10-06', 4500);
insert into transactions (id, account_id, date, amount_cents, memo, description)
  values (
    'c4000000-0000-4000-8000-000000000004', 'c1000000-0000-4000-8000-000000000003', '2026-09-17',
    2500, 'Payment Thank You - Web', 'Payment Thank You - Web'
  );
do $$
begin
  assert not exists(
    select 1 from card_payments where card_transaction_id = 'c4000000-0000-4000-8000-000000000004'
  ),
    'ambiguous payment linked on sync';
end
$$;
insert into card_statements (account_id, closes_on, due_on, balance_cents)
  values ('c1000000-0000-4000-8000-000000000003', '2026-09-14', '2026-10-08', 4500);
do $$
begin
  assert not exists(
    select 1 from card_payments where card_transaction_id = 'c4000000-0000-4000-8000-000000000004'
  ),
    'ambiguous payment linked on statement save';
end
$$;
rollback;
\echo 'card payment autolink tests passed'

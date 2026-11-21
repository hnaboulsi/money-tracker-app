\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('13000000-0000-4000-8000-000000000001', 'Test card', 'credit');
insert into cards (id, name, account_id, open_date)
  values (
    '73000000-0000-4000-8000-000000000001', 'Test card', '13000000-0000-4000-8000-000000000001',
    '2026-01-01'
  );
insert into card_credits (id, card_id, name, amount_cents, period, resets)
  values (
    '83000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000001', 'Test credit',
    2000, 'monthly', 'calendar'
  );
insert into transactions (id, account_id, date, amount_cents, memo, category)
  values
    (
      '23000000-0000-4000-8000-000000000001', '13000000-0000-4000-8000-000000000001', '2026-10-31',
      -2000, 'Manual purchase', 'Shopping'
    ),
    (
      '23000000-0000-4000-8000-000000000002', '13000000-0000-4000-8000-000000000001', '2026-11-02',
      2000, 'Posted credit', null
    );
insert into followups (id, purchase_id, credit_id, expected_cents, due_on)
  values (
    '93000000-0000-4000-8000-000000000001', '23000000-0000-4000-8000-000000000001',
    '83000000-0000-4000-8000-000000000001', 2000, '2026-11-15'
  );
select reconcile_followup(
  '93000000-0000-4000-8000-000000000001', '23000000-0000-4000-8000-000000000002'
) \g /dev/null
-- A normal manual-to-bank match must preserve linked receipts and the actual purchase period.
update transactions
  set
    source = 'simplefin',
    source_id = 'test-source',
    manual_date = date,
    matched_at = now(),
    date = '2026-11-01'
  where id = '23000000-0000-4000-8000-000000000001';
do $$
begin
  assert(
    select date from credit_uses where transaction_id = '23000000-0000-4000-8000-000000000002'
  ) = '2026-10-31',
    'sync changed benefit usage period';
  assert(
    select received_cents from followup_status where id = '93000000-0000-4000-8000-000000000001'
  ) = 2000,
    'sync lost receipt';
end
$$;
update transactions
  set
    source = 'simplefin',
    source_id = 'test-receipt',
    manual_date = date,
    matched_at = now(),
    date = '2026-11-03'
  where id = '23000000-0000-4000-8000-000000000002';

-- Closing a card must not prevent closing an existing follow-up.
update cards set closed_on = '2026-11-03' where id = '73000000-0000-4000-8000-000000000001';
update followups set closed = true where id = '93000000-0000-4000-8000-000000000001';

-- A refund linked to a pending purchase cannot reduce posted spending.
insert into transactions (id, account_id, date, amount_cents, memo, pending)
  values (
    '23000000-0000-4000-8000-000000000003', '13000000-0000-4000-8000-000000000001', '2026-11-01',
    -1000, 'Pending purchase', true
  );
insert into transactions (account_id, date, amount_cents, memo, refund_of)
  values (
    '13000000-0000-4000-8000-000000000001', '2026-11-02', 1000, 'Refund of pending purchase',
    '23000000-0000-4000-8000-000000000003'
  );
do $$
begin
  assert not exists(select 1 from spending_entries where memo = 'Refund of pending purchase'),
    'unposted purchase refund reduced spending';
end
$$;
rollback;
\echo 'follow-up receipt tests passed'

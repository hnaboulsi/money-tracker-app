\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';

-- Nina: two $30 streaming purchases ($15 IOU each) and a $60 desk lamp
insert into accounts (id, name, kind)
  values
    ('51000000-0000-4000-8000-000000000001', 'PP card', 'credit'),
    ('51000000-0000-4000-8000-000000000002', 'PP bank', 'checking');
insert into transactions (id, account_id, date, amount_cents, memo, category, source)
  values
    (
      '52000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001', '2026-08-14',
      -3000, 'Streaming Aug', 'Subscriptions', 'simplefin'
    ),
    (
      '52000000-0000-4000-8000-000000000002', '51000000-0000-4000-8000-000000000001', '2026-09-14',
      -3000, 'Streaming Sep', 'Subscriptions', 'simplefin'
    ),
    (
      '52000000-0000-4000-8000-000000000003', '51000000-0000-4000-8000-000000000001', '2026-09-16',
      -6000, 'Desk lamp', 'Shopping', 'simplefin'
    ),
    (
      '52000000-0000-4000-8000-000000000004', '51000000-0000-4000-8000-000000000002', '2026-09-20',
      1500, 'ZELLE FROM NINA', null, 'simplefin'
    ),
    (
      '52000000-0000-4000-8000-000000000005', '51000000-0000-4000-8000-000000000002', '2026-09-21',
      2500, 'ZELLE FROM NINA', null, 'simplefin'
    );
insert into people (id, name) values ('53000000-0000-4000-8000-000000000001', 'Nina');
insert into ious (person_id, amount_cents, date, memo, transaction_id)
  values
    (
      '53000000-0000-4000-8000-000000000001', 1500, '2026-08-14', 'Streaming Aug',
      '52000000-0000-4000-8000-000000000001'
    ),
    (
      '53000000-0000-4000-8000-000000000001', 1500, '2026-09-14', 'Streaming Sep',
      '52000000-0000-4000-8000-000000000002'
    ),
    (
      '53000000-0000-4000-8000-000000000001', 6000, '2026-09-16', 'Desk lamp',
      '52000000-0000-4000-8000-000000000003'
    );

create function pg_temp.check_step(want bigint, what text) returns void language plpgsql as $$
begin
  assert (select balance_cents=want from person_balances where name='Nina'), what;
end $$;

do $$
declare
  spent bigint;
begin
  perform pg_temp.check_step(9000, 'initial');
  perform log_and_apply(
    'apply_repayment_change',
    'record_repayment',
    '{"payment_id":"52000000-0000-4000-8000-000000000004","person":"Nina","allocations":[{"purchase_id":"52000000-0000-4000-8000-000000000001","amount_cents":1500}]}',
    'zelle aug',
    null
  );
  perform pg_temp.check_step(7500, '$15 Zelle for August');
  perform log_and_apply(
    'apply_repayment_change',
    'record_repayment',
    '{"cash":true,"date":"2026-09-20","person":"Nina","allocations":[{"purchase_id":"52000000-0000-4000-8000-000000000002","amount_cents":1500}]}',
    'cash sep',
    null
  );
  perform pg_temp.check_step(6000, '$15 cash for September');
  perform log_and_apply(
    'apply_repayment_change',
    'record_repayment',
    '{"payment_id":"52000000-0000-4000-8000-000000000005","person":"Nina","allocations":[{"purchase_id":"52000000-0000-4000-8000-000000000003","amount_cents":2500}]}',
    'zelle lamp',
    null
  );
  perform pg_temp.check_step(3500, '$25 Zelle toward the lamp');
  perform log_and_apply(
    'apply_repayment_change',
    'record_repayment',
    '{"cash":true,"date":"2026-09-22","person":"Nina","allocations":[{"purchase_id":"52000000-0000-4000-8000-000000000003","amount_cents":3500}]}',
    'cash lamp',
    null
  );
  perform pg_temp.check_step(0, 'remaining $35 in cash');
  assert(
    select count(*)
    from iou_status
    where person = 'Nina' and status = 'paid' and purchase_id::text like '52%'
  ) = 3,
    'not all paid';

  -- spending: $120 bought - $90 repaid (bank and cash) = $30, each repayment once, entry_id unique
  select sum(spent_cents)
  into spent
  from spending_entries
  where refund_of::text like '52%' or id::text like '52%';
  assert spent = 3000, format('spending %s, expected 3000', spent);
  assert(select count(*) = count(distinct entry_id) from spending_entries), 'entry_id not unique';
  assert(
    select count(*)
    from spending_entries
    where memo like 'Cash repayment:%' and refund_of::text like '52%'
  ) = 2,
    'cash repayments not in spending';

  -- a cash repayment past what is owed is refused
  begin
    insert into ious (person_id, amount_cents, date, transaction_id, cash)
      values (
        '53000000-0000-4000-8000-000000000001', -1, '2026-09-23',
        '52000000-0000-4000-8000-000000000003', true
      );
    raise exception 'over-repaid in cash';
  exception
    when raise_exception then
      if sqlerrm = 'over-repaid in cash' then
        raise;
      end if;
  end;

  -- the same debt can't be entered twice (from the purchase page or MCP)
  begin
    insert into ious (person_id, amount_cents, date, transaction_id)
      values (
        '53000000-0000-4000-8000-000000000001', 1500, '2026-08-14',
        '52000000-0000-4000-8000-000000000001'
      );
    raise exception 'duplicate IOU';
  exception
    when unique_violation then
      null;
  end;

  -- undo a wrong repayment: what is owed comes back and the row stays in the Archive
  delete from ious where memo like 'Paid back in cash: Desk lamp';
  perform pg_temp.check_step(3500, 'after undoing the $35 cash');
  assert exists(
    select 1
    from archive
    where table_name = 'ious' and row ->> 'memo' like 'Paid back in cash: Desk lamp'
  ),
    'undone repayment not archived';
end
$$;
rollback;
\echo 'people repayment tests passed'

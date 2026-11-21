\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values
    ('41000000-0000-4000-8000-000000000001', 'IOU card', 'credit'),
    ('41000000-0000-4000-8000-000000000002', 'IOU bank', 'checking');

-- Priya's half of two music plans, a promo credit on the first, and the repayments
insert into transactions (id, account_id, date, amount_cents, memo, category, source)
  values
    (
      '42000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000001', '2026-08-03',
      -3000, 'Music plan', 'Subscriptions', 'simplefin'
    ),
    (
      '42000000-0000-4000-8000-000000000002', '41000000-0000-4000-8000-000000000001', '2026-08-04',
      -3000, 'Music plan', 'Subscriptions', 'simplefin'
    ),
    (
      '42000000-0000-4000-8000-000000000003', '41000000-0000-4000-8000-000000000001', '2026-08-07',
      1000, 'Promo credit', null, 'simplefin'
    ),
    (
      '42000000-0000-4000-8000-000000000004', '41000000-0000-4000-8000-000000000002', '2026-09-05',
      500, 'ZELLE FROM PRIYA', 'Gifts', 'simplefin'
    ),
    (
      '42000000-0000-4000-8000-000000000005', '41000000-0000-4000-8000-000000000002', '2026-09-10',
      2500, 'ZELLE FROM PRIYA', null, 'simplefin'
    ),
    (
      '42000000-0000-4000-8000-000000000006', '41000000-0000-4000-8000-000000000002', '2026-09-11',
      100, 'ZELLE FROM PRIYA', null, 'simplefin'
    );
update transactions
  set refund_of = '42000000-0000-4000-8000-000000000001', refund_kind = 'credit'
  where id = '42000000-0000-4000-8000-000000000003';
insert into people (id, name) values ('43000000-0000-4000-8000-000000000001', 'Priya');
insert into ious (person_id, amount_cents, date, memo, transaction_id)
  values
    (
      '43000000-0000-4000-8000-000000000001', 1500, '2026-08-03', 'Music plan',
      '42000000-0000-4000-8000-000000000001'
    ),
    (
      '43000000-0000-4000-8000-000000000001', 1500, '2026-08-04', 'Music plan',
      '42000000-0000-4000-8000-000000000002'
    );
do $$
declare
  total bigint;
begin
  -- partial repayment: $5 of the first $15
  perform log_and_apply(
    'apply_repayment_change',
    'record_repayment',
    '{"payment_id":"42000000-0000-4000-8000-000000000004","person":"Priya","allocations":[{"purchase_id":"42000000-0000-4000-8000-000000000001","amount_cents":500}]}',
    'r1',
    null
  );
  assert(
    select status from iou_status where purchase_id = '42000000-0000-4000-8000-000000000001'
  ) = 'partial',
    'partial repayment not partial';
  assert(
    select status from iou_status where purchase_id = '42000000-0000-4000-8000-000000000002'
  ) = 'unpaid',
    'other purchase not unpaid';
  assert(select balance_cents from person_balances where name = 'Priya') = 2500,
    'balance after partial';

  -- one payment split across both purchases
  perform log_and_apply(
    'apply_repayment_change',
    'record_repayment',
    '{"payment_id":"42000000-0000-4000-8000-000000000005","person":"Priya","allocations":[{"purchase_id":"42000000-0000-4000-8000-000000000001","amount_cents":1000},{"purchase_id":"42000000-0000-4000-8000-000000000002","amount_cents":1500}]}',
    'r2',
    null
  );
  assert(select count(*) from iou_status where status = 'paid' and person = 'Priya') = 2,
    'split payment did not pay both';
  assert(select balance_cents from person_balances where name = 'Priya') = 0, 'balance after split';

  -- spending: $60 - $10 credit - $30 repaid; the categorized Zelle never counts on its own
  select sum(spent_cents)
  into total
  from spending_entries
  where id in (
    select id
    from transactions
    where account_id in (
      '41000000-0000-4000-8000-000000000001', '41000000-0000-4000-8000-000000000002'
    )
  );
  assert total = 2000, format('spending %s, expected 2000', total);
  assert not exists(
    select 1
    from spending_entries
    where category = 'Gifts' and refund_of is null and id = '42000000-0000-4000-8000-000000000004'
  ),
    'repayment counted on its own';

  -- guards: a payment used past its amount, repaying past what is owed, and a used payment linked as a refund
  begin
    insert into ious (person_id, amount_cents, date, transaction_id, payment_id)
      values (
        '43000000-0000-4000-8000-000000000001', -1, '2026-09-05',
        '42000000-0000-4000-8000-000000000002', '42000000-0000-4000-8000-000000000004'
      );
    raise exception 'payment over-used';
  exception
    when raise_exception then
      if sqlerrm = 'payment over-used' then
        raise;
      end if;
  end;
  begin
    insert into ious (person_id, amount_cents, date, transaction_id, payment_id)
      values (
        '43000000-0000-4000-8000-000000000001', -100, '2026-09-11',
        '42000000-0000-4000-8000-000000000002', '42000000-0000-4000-8000-000000000006'
      );
    raise exception 'over-repaid';
  exception
    when raise_exception then
      if sqlerrm = 'over-repaid' then
        raise;
      end if;
  end;
  begin
    update transactions
      set refund_of = '42000000-0000-4000-8000-000000000002'
      where id = '42000000-0000-4000-8000-000000000005';
    raise exception 'double counted';
  exception
    when raise_exception then
      if sqlerrm = 'double counted' then
        raise;
      end if;
  end;

  -- a failed repayment leaves no change-log row behind
  begin
    perform log_and_apply(
      'apply_repayment_change',
      'record_repayment',
      '{"payment_id":"42000000-0000-4000-8000-000000000006","person":"Priya","allocations":[{"purchase_id":"42000000-0000-4000-8000-000000000002","amount_cents":100}]}',
      'r3',
      null
    );
    raise exception 'over-repaid via chat';
  exception
    when raise_exception then
      if sqlerrm = 'over-repaid via chat' then
        raise;
      end if;
  end;
  assert not exists(select 1 from change_log where summary = 'r3'), 'failed repayment logged';

  -- pledges: shown apart, not owed, not cleared by settling up
  perform log_and_apply(
    'apply_repayment_change',
    'add_pledge',
    '{"person":"Priya","amount_cents":4000,"date":"2026-09-12","memo":"Will chip in for the group gift"}',
    'p',
    null
  );
  assert(
    select balance_cents = 0 and pledged_cents = 4000 from person_balances where name = 'Priya'
  ),
    'pledge counted as owed';

  -- a pledge the owner made (negative) is not owed either
  insert into ious (person_id, amount_cents, date, memo, pledge)
    values (
      '43000000-0000-4000-8000-000000000001', -10000, '2026-09-12', 'Pledge to the raffle', true
    );
  assert(
    select balance_cents = 0 and pledged_cents = -6000 from person_balances where name = 'Priya'
  ),
    'owner pledge counted as owed';
  delete from ious where memo = 'Pledge to the raffle';
  insert into ious (person_id, amount_cents, date, memo)
    values ('43000000-0000-4000-8000-000000000001', 700, '2026-09-12', 'Lunch');
  perform settle_person('43000000-0000-4000-8000-000000000001', '2026-09-13');
  assert(
    select balance_cents = 0 and pledged_cents = 4000 from person_balances where name = 'Priya'
  ),
    'settle touched the pledge';
  begin
    insert into ious (person_id, amount_cents, date, pledge, payment_id)
      values (
        '43000000-0000-4000-8000-000000000001', -100, '2026-09-11', true,
        '42000000-0000-4000-8000-000000000006'
      );
    raise exception 'paid pledge';
  exception
    when check_violation then
      null;
  end;
end
$$;
rollback;
\echo 'iou repayment tests passed'

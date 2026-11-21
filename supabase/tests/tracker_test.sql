\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values
    ('15000000-0000-4000-8000-000000000001', 'Tracker card', 'credit'),
    ('15000000-0000-4000-8000-000000000002', 'Tracker bank', 'checking');
insert into transactions (id, account_id, date, amount_cents, memo, description, category, source)
  values
    (
      '16000000-0000-4000-8000-000000000001', '15000000-0000-4000-8000-000000000001', '2026-09-08',
      -200000, 'Laptop Store', 'LAPTOP STORE ONLINE', 'Electronics', 'simplefin'
    ),
    (
      '16000000-0000-4000-8000-000000000002', '15000000-0000-4000-8000-000000000002', '2026-09-12',
      50000, 'ZELLE FROM THEO', 'ZELLE FROM THEO', 'Transfer', 'simplefin'
    ),
    (
      '16000000-0000-4000-8000-000000000003', '15000000-0000-4000-8000-000000000001', '2026-09-18',
      -10000, 'Costco', 'COSTCO WHSE #0042', null, 'simplefin'
    ),
    (
      '16000000-0000-4000-8000-000000000004', '15000000-0000-4000-8000-000000000001', '2026-09-19',
      -1500, 'TST* CORNER BAGELS #3', 'TST* CORNER BAGELS #3', null, 'simplefin'
    );

do $$
declare
  d uuid;
begin
  -- reimbursement: original charge kept, personal spending is net
  perform edit_transactions_now(
    '[{"id":"16000000-0000-4000-8000-000000000002","refund_of":"16000000-0000-4000-8000-000000000001","refund_kind":"reimbursement"}]'
  );
  assert(
    select amount_cents from transactions where id = '16000000-0000-4000-8000-000000000001'
  ) = -200000,
    'original charge changed';
  assert(select sum(spent_cents) from spending_entries where category = 'Electronics') = 150000,
    'personal spending should be $1,500';

  -- Splitting goes through set_transaction_splits, so the tracker tool of that name is refused.
  assert to_regclass('public.transaction_splits') is null, 'unexpected transaction_splits table';
  update transactions set category = 'Groceries' where id = '16000000-0000-4000-8000-000000000003';
  insert into transactions (account_id, date, amount_cents, memo, category)
    values ('15000000-0000-4000-8000-000000000001', '2026-09-18', -100, 'Fixtures', 'Household');
  begin
    insert into change_log (tool, args, summary)
      values ('split_transaction', '{}', 'split')
      returning id into d;
    perform apply_tracker_change(d);
    raise exception 'split_transaction was accepted';
  exception
    when raise_exception then
      assert sqlerrm = 'Unknown tracker tool split_transaction', 'wrong unknown-tool error';
  end;
  update transactions
    set category = 'Food & Dining:Coffee Shops'
    where id = '16000000-0000-4000-8000-000000000004';
  insert into change_log (tool, args, summary)
    values ('rename_category', '{"from":"Food & Dining","to":"Food"}', 'rn')
    returning id into d;
  perform apply_tracker_change(d);
  assert(
    select category from transactions where id = '16000000-0000-4000-8000-000000000004'
  ) = 'Food:Coffee Shops',
    'subcategory not renamed';
  begin
    insert into change_log (tool, args, summary)
      values ('rename_category', '{"from":"Groceries","to":"Household"}', 'clash')
      returning id into d;
    perform apply_tracker_change(d);
    raise exception 'rename onto existing accepted';
  exception
    when raise_exception then
      if sqlerrm = 'rename onto existing accepted' then
        raise;
      end if;
  end;
  insert into change_log (tool, args, summary)
    values ('rename_category', '{"from":"Groceries","to":"Household","merge":true}', 'merge')
    returning id into d;
  perform apply_tracker_change(d);
  assert(
    select category from transactions where id = '16000000-0000-4000-8000-000000000003'
  ) = 'Household',
    'merge did not move the category';

  -- An account can be removed when it has no transactions.
  insert into accounts (name, kind) values ('Empty test account', 'checking');
  assert remove_tracker_item('account', 'Empty test account') is not null,
    'empty account not removed';
  begin
    perform remove_tracker_item('account', 'Tracker bank');
    raise exception 'account with history removed';
  exception
    when raise_exception then
      if sqlerrm = 'account with history removed' then
        raise;
      end if;
  end;

  -- shared expense: one IOU per person per purchase, re-running updates it
  insert into change_log (tool, args, summary)
    values (
      'allocate_shared_expense',
      '{"transaction_id":"16000000-0000-4000-8000-000000000003","shares":[{"person":"Maya","amount_cents":5000}]}',
      'share'
    )
    returning id into d;
  perform apply_tracker_change(d);
  insert into change_log (tool, args, summary)
    values (
      'allocate_shared_expense',
      '{"transaction_id":"16000000-0000-4000-8000-000000000003","shares":[{"person":"Maya","amount_cents":4000}]}',
      'share2'
    )
    returning id into d;
  perform apply_tracker_change(d);
  assert(
    select count(*) from ious where transaction_id = '16000000-0000-4000-8000-000000000003'
  ) = 1,
    'shared expense duplicated';
  assert(
    select amount_cents from ious where transaction_id = '16000000-0000-4000-8000-000000000003'
  ) = 4000,
    'shared expense not updated';

  -- a later call for someone else counts Maya's kept $40: $60.01 more would exceed the $100 purchase
  begin
    perform log_and_apply(
      'apply_tracker_change',
      'allocate_shared_expense',
      '{"transaction_id":"16000000-0000-4000-8000-000000000003","shares":[{"person":"Theo","amount_cents":6001}]}',
      'over',
      null
    );
    raise exception 'over-allocation applied';
  exception
    when raise_exception then
      if sqlerrm = 'over-allocation applied' then
        raise;
      end if;
  end;
  assert(
    select sum(amount_cents) from ious where transaction_id = '16000000-0000-4000-8000-000000000003'
  ) = 4000,
    'over-allocation left an IOU';
  assert not exists(select 1 from change_log where summary = 'over'),
    'over-allocation left a log row';
  perform log_and_apply(
    'apply_tracker_change',
    'allocate_shared_expense',
    '{"transaction_id":"16000000-0000-4000-8000-000000000003","shares":[{"person":"Theo","amount_cents":6000}]}',
    'exact',
    null
  );
  assert(
    select sum(amount_cents) from ious where transaction_id = '16000000-0000-4000-8000-000000000003'
  ) = 10000,
    'exact allocation refused';
  delete
    from ious
    where transaction_id = '16000000-0000-4000-8000-000000000003'
      and person_id = (select id from people where name = 'Theo');

  -- undo match: your entry back on its own date, bank row as its own transaction
  insert into transactions (
    id, account_id, date, amount_cents, memo, description, source, source_id, manual_date,
    matched_at
  )
    values (
      '16000000-0000-4000-8000-000000000020', '15000000-0000-4000-8000-000000000001', '2026-09-30',
      -4200, 'Dinner', 'RESTAURANT XYZ', 'simplefin', 'sf-dinner', '2026-09-28', now()
    );
  insert into change_log (tool, args, summary)
    values ('undo_match', '{"id":"16000000-0000-4000-8000-000000000020"}', 'u')
    returning id into d;
  perform apply_repayment_change(d);
  assert(
    select date = '2026-09-28' and source = 'manual' and source_id is null
    from transactions
    where id = '16000000-0000-4000-8000-000000000020'
  ),
    'manual entry not restored';
  assert(
    select count(*) from transactions where source_id = 'sf-dinner' and date = '2026-09-30'
  ) = 1,
    'bank row not split back off';

  -- an annual fee charged in September, reversed in October, linked
  insert into transactions (id, account_id, date, amount_cents, memo, category, source)
    values
      (
        '16000000-0000-4000-8000-000000000030', '15000000-0000-4000-8000-000000000001',
        '2026-09-05', -40000, 'ANNUAL MEMBERSHIP FEE', 'Credit Card Annual Fee', 'simplefin'
      ),
      (
        '16000000-0000-4000-8000-000000000031', '15000000-0000-4000-8000-000000000001',
        '2026-10-05', 40000, 'MEMBERSHIP FEE REVERSAL', 'Credit Card Annual Fee', 'simplefin'
      );
  update transactions
    set refund_of = '16000000-0000-4000-8000-000000000030'
    where id = '16000000-0000-4000-8000-000000000031';
  assert(select refunds_in_purchase_month from app_settings), 'setting should default on';
  assert(
    select sum(spent_cents)
    from spending_entries
    where category = 'Credit Card Annual Fee' and date >= '2026-09-01' and date < '2026-10-01'
  ) = 0,
    'fee should net to 0 in September';
  assert not exists(
    select 1
    from spending_entries
    where category = 'Credit Card Annual Fee' and date >= '2026-10-01'
  ),
    'refund should not land in October';
  insert into change_log (tool, args, summary)
    values ('update_settings', '{"refunds_in_purchase_month":false}', 'off')
    returning id into d;
  perform apply_setting_change(d);
  assert(
    select sum(spent_cents)
    from spending_entries
    where category = 'Credit Card Annual Fee' and date >= '2026-09-01' and date < '2026-10-01'
  ) = 40000,
    'off: fee counts in September';
  assert(
    select sum(spent_cents)
    from spending_entries
    where category = 'Credit Card Annual Fee' and date >= '2026-10-01' and date < '2026-11-01'
  ) = -40000,
    'off: refund counts in October';
  update app_settings set refunds_in_purchase_month = true;
end
$$;
rollback;
\echo 'tracker tool tests passed'

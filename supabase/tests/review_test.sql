\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('11000000-0000-0000-0000-000000000001', 'Review card', 'credit');
insert into transactions (
  id, account_id, date, amount_cents, memo, description, category, spending_type, pending, stale
)
  values
    (
      '21000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001', '2026-10-31',
      -10000, 'purchase', 'Test Grocer', 'Groceries', 'auto', false, false
    ),
    (
      '21000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000001', '2026-11-02',
      3000, 'partial credit', null, null, 'auto', false, false
    ),
    (
      '21000000-0000-0000-0000-000000000003', '11000000-0000-0000-0000-000000000001', '2026-11-03',
      2000, 'remaining credit', null, null, 'auto', false, false
    ),
    (
      '21000000-0000-0000-0000-000000000004', '11000000-0000-0000-0000-000000000001', '2026-10-31',
      -9999, 'payment', null, null, 'transfer', false, false
    ),
    (
      '21000000-0000-0000-0000-000000000005', '11000000-0000-0000-0000-000000000001', '2026-10-31',
      -9999, 'pending', null, null, 'auto', true, false
    ),
    (
      '21000000-0000-0000-0000-000000000006', '11000000-0000-0000-0000-000000000001', '2026-10-31',
      -9999, 'stale', null, null, 'auto', false, true
    ),
    (
      '21000000-0000-0000-0000-000000000007', '11000000-0000-0000-0000-000000000001', '2026-10-31',
      -9999, 'imported payment', null, 'Credit Card Payment', 'auto', false, false
    ),
    (
      '21000000-0000-0000-0000-000000000008', '11000000-0000-0000-0000-000000000001', '2026-10-31',
      -100, 'override', 'Test Grocer', 'Dining', 'auto', false, false
    ),
    (
      '21000000-0000-0000-0000-000000000009', '11000000-0000-0000-0000-000000000001', '2026-10-31',
      9999, 'income', null, null, 'auto', false, false
    );
do $$
begin
  assert(
    select sum(spent_cents)
    from spending_entries
    where account_id = '11000000-0000-0000-0000-000000000001'
  ) = 10100,
    'spending includes transfers, pending, stale or income';
end
$$;
insert into cards (id, name, account_id, open_date)
  values (
    '71000000-0000-0000-0000-000000000001', 'Review card', '11000000-0000-0000-0000-000000000001',
    '2026-01-01'
  );
insert into card_credits (id, card_id, name, amount_cents, period, resets)
  values (
    '81000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-000000000001',
    'Review benefit', 5000, 'monthly', 'calendar'
  );
insert into followups (id, purchase_id, credit_id, expected_cents, due_on)
  values (
    '91000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001',
    '81000000-0000-0000-0000-000000000001', 5000, '2026-11-15'
  );
do $$
begin
  assert(
    select received_cents from followup_status where id = '91000000-0000-0000-0000-000000000001'
  ) = 0,
    'expectation treated as received';
end
$$;
select reconcile_followup(
  '91000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000002'
) \g /dev/null
do $$
begin
  assert(
    select received_cents from followup_status where id = '91000000-0000-0000-0000-000000000001'
  ) = 3000,
    'partial receipt';
  assert(
    select date from spending_entries where id = '21000000-0000-0000-0000-000000000002'
  ) = (select date from transactions where id = '21000000-0000-0000-0000-000000000001'),
    'refund must count in the purchase month (default setting)';
  assert(
    select category from spending_entries where id = '21000000-0000-0000-0000-000000000002'
  ) = 'Groceries',
    'refund lost original category';
  assert(
    select date from credit_uses where transaction_id = '21000000-0000-0000-0000-000000000002'
  ) = '2026-10-31',
    'benefit counted in posting period instead of purchase period';
  begin
    update credit_uses
      set amount_cents = 2999
      where transaction_id = '21000000-0000-0000-0000-000000000002';
    raise exception 'reconciled benefit edit allowed';
  exception
    when raise_exception then
      if sqlerrm not like '%Undo the receipt link%' then
        raise;
      end if;
  end;
  assert(
    select amount_cents = 3000
    from credit_uses
    where transaction_id = '21000000-0000-0000-0000-000000000002'
  ),
    'receipt use changed';
  begin
    perform reconcile_followup(
      '91000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000002'
    );
    raise exception 'double receipt was allowed';
  exception
    when raise_exception then
      if sqlerrm not like '%already reconciled%' then
        raise;
      end if;
  end;
  begin
    update transactions set amount_cents = 3500 where id = '21000000-0000-0000-0000-000000000002';
    raise exception 'receipt mutation was allowed';
  exception
    when raise_exception then
      if sqlerrm not like '%Undo receipt%' then
        raise;
      end if;
  end;
end
$$;
select reconcile_followup(
  '91000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000003'
) \g /dev/null
do $$
begin
  assert(
    select received_cents from followup_status where id = '91000000-0000-0000-0000-000000000001'
  ) = 5000,
    'partial receipts did not add';
end
$$;
select unlink_followup_receipt(
  '91000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000002'
) \g /dev/null
do $$
begin
  assert not exists(
    select 1 from credit_uses where transaction_id = '21000000-0000-0000-0000-000000000002'
  ),
    'undo left benefit use';
  assert(
    select refund_of is null from transactions where id = '21000000-0000-0000-0000-000000000002'
  ),
    'undo left refund link';
end
$$;

-- Restoring an archived use restores its complete receipt accounting.
select restore_archived(
  (
    select id
    from archive
    where table_name = 'credit_uses'
      and row ->> 'transaction_id' = '21000000-0000-0000-0000-000000000002'
  )
) \g /dev/null
do $$
begin
  assert(
    select received_cents from followup_status where id = '91000000-0000-0000-0000-000000000001'
  ) = 5000,
    'restore lost receipt status';
  assert(
    select refund_of from transactions where id = '21000000-0000-0000-0000-000000000002'
  ) = '21000000-0000-0000-0000-000000000001',
    'restore lost spending refund link';
  assert(
    select count(*) from credit_uses where transaction_id = '21000000-0000-0000-0000-000000000002'
  ) = 1,
    'restore duplicated usage';
end
$$;
select unlink_followup_receipt(
  '91000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000002'
) \g /dev/null
-- Confirmation is a transaction, and the change cannot be applied twice.
insert into change_log (id, tool, args, summary)
  values (
    'a1000000-0000-0000-0000-000000000001', 'save_card', '{"name":"Confirmation fixture"}',
    'card preview'
  );
select apply_review_change('a1000000-0000-0000-0000-000000000001') \g /dev/null
do $$
begin
  assert(
    select status from change_log where id = 'a1000000-0000-0000-0000-000000000001'
  ) = 'applied',
    'change not applied';
  begin
    perform apply_review_change('a1000000-0000-0000-0000-000000000001');
    raise exception 'reapplied applied change';
  exception
    when no_data_found then
      null;
  end;
end
$$;

-- Confirming a change works from the JSON snapshot stored with it.
do $$
declare
  change_id uuid;
  f_id uuid;
  r_id uuid;
  card_id uuid;
  snap jsonb;
begin
  insert into change_log (tool, args, summary)
    values (
      'save_card',
      '{"name":"MCP test card","account_id":"11000000-0000-0000-0000-000000000001","annual_fee_cents":9500,"fee_date":"2026-01-01","open_date":"2025-01-01"}',
      'card preview'
    )
    returning id into change_id;
  card_id := apply_review_change(change_id);
  assert(select annual_fee_cents from cards where id = card_id) = 9500, 'MCP card not saved';
  select to_jsonb(t)
  into snap
  from transactions t
  where id = '21000000-0000-0000-0000-000000000001';
  insert into change_log (tool, args, summary, before)
    values (
      'track_expected',
      '{"purchase_id":"21000000-0000-0000-0000-000000000001","expected_cents":3000,"due_on":"2026-11-20","memo":"Returned item"}',
      'refund preview',
      snap
    )
    returning id into change_id;
  f_id := apply_review_change(change_id);
  assert(select received_cents from followup_status where id = f_id) = 0,
    'MCP expectation counted as received';
  select jsonb_build_object('followup', to_jsonb(f), 'receipt', to_jsonb(t))
  into snap
  from followups f, transactions t
  where f.id = f_id and t.id = '21000000-0000-0000-0000-000000000002';
  insert into change_log (tool, args, summary, before)
    values (
      'reconcile_receipt',
      jsonb_build_object(
        'followup_id', f_id, 'transaction_id', '21000000-0000-0000-0000-000000000002'
      ),
      'receipt preview',
      snap
    )
    returning id into change_id;
  r_id := apply_review_change(change_id);
  assert(select received_cents from followup_status where id = f_id) = 3000,
    'MCP reconciliation not saved';
  perform unlink_followup_receipt(f_id, r_id);
  assert(select received_cents from followup_status where id = f_id) = 0, 'undo failed';
  select to_jsonb(f) into snap from followups f where id = f_id;
  insert into change_log (tool, args, summary, before)
    values ('close_followup', jsonb_build_object('id', f_id, 'closed', true), 'close preview', snap)
    returning id into change_id;
  perform apply_review_change(change_id);
  assert(select closed from followups where id = f_id), 'MCP close failed';
  insert into change_log (tool, args, summary, before)
    values (
      'close_followup', jsonb_build_object('id', f_id, 'closed', false), 'stale close preview', snap
    )
    returning id into change_id;
  begin
    perform apply_review_change(change_id);
    raise exception 'stale change was allowed';
  exception
    when raise_exception then
      if sqlerrm not like '%changed since it was read%' then
        raise;
      end if;
  end;
  assert(select status from change_log where id = change_id) = 'pending',
    'failed change was consumed';
end
$$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000099';
do $$
begin
  assert not exists(select 1 from spending_entries), 'stranger sees spending';
  assert not exists(select 1 from followup_status), 'stranger sees followups';
  begin
    perform reconcile_followup(
      '91000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000002'
    );
    raise exception 'stranger reconciled';
  exception
    when no_data_found then
      null;
  end;
end
$$;
reset role;
set role mcp_reader;
do $$
begin
  assert exists(select 1 from spending_entries), 'reader cannot see spending';
  begin
    perform apply_review_change('a1000000-0000-0000-0000-000000000001');
    raise exception 'reader applied';
  exception
    when insufficient_privilege then
      null;
  end;
end
$$;
reset role;
rollback;
\echo 'review tests passed'

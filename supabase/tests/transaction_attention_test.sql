\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('a1000000-0000-4000-8000-000000000001', 'Attention test', 'checking');
insert into transactions (id, account_id, date, amount_cents, memo, source, tags)
  values
    (
      'a2000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', '2026-10-01',
      -100, 'Blank purchase', 'simplefin', array['flagged', 'keep']
    ),
    (
      'a2000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', '2026-10-01',
      200, 'Blank income', 'simplefin', '{}'
    );
insert into transactions (
  account_id, date, amount_cents, memo, pending, stale, spending_type, refund_of
)
  values
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-01', -100, 'Pending', true, false, 'auto',
      null
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-01', -100, 'Stale', false, true, 'auto', null
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-01', -100, 'Transfer', false, false,
      'transfer', null
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-01', 100, 'Linked refund', false, false,
      'auto', 'a2000000-0000-4000-8000-000000000001'
    );
do $$
declare
  ids uuid[] := array[
    'a2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002'
  ]::uuid[];
  before_rows jsonb;
  result jsonb;
begin
  assert(
    select count(*)
    from uncategorized_transactions
    where account_id = 'a1000000-0000-4000-8000-000000000001'
  ) = 2;
  select jsonb_agg(to_jsonb(t) - 'category')
  into before_rows
  from (select * from transactions where id = any(ids) order by id) t;
  perform bulk_transaction_action(ids, 'category', 'Test Dining');
  assert not exists(select 1 from uncategorized_transactions where id = ids[1]),
    'bulk category must resolve missing-category attention';
  assert not exists(select 1 from uncategorized_transactions where id = ids[2]),
    'categorized incoming money is handled like any row';
  assert before_rows = (
    select jsonb_agg(to_jsonb(t) - 'category')
    from (select * from transactions where id = any(ids) order by id) t
  ),
    'bulk category changed other data';
  result := edit_transactions_now(
    jsonb_build_array(jsonb_build_object('id', ids[1], 'category', 'Test Groceries'))
  );
  perform undo_logged_change((result ->> 'log')::uuid);
  assert(select category = 'Test Dining' from transactions where id = ids[1]),
    'supported transaction undo must restore the category';
  perform edit_transactions_now(
    jsonb_build_array(jsonb_build_object('id', ids[1], 'category', 'Test Groceries'))
  );
  assert not exists(select 1 from uncategorized_transactions where id = ids[1]);
  assert(select tags from transactions where id = ids[1]) = array['flagged', 'keep'],
    'MCP category cleared a flag';
  update transactions set category = '   ' where id = ids[1];
  assert exists(select 1 from uncategorized_transactions where id = ids[1]),
    'clear category must restore attention';
  update transactions set category = 'Uncategorized' where id = ids[1];
  assert exists(select 1 from uncategorized_transactions where id = ids[1]),
    'placeholder must remain attention';
end
$$;

-- Imports use the same INSERT trigger however they start. Existing categories stay as they are.
insert into transactions (account_id, date, amount_cents, memo, description, category, source)
  values
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-01', -100, 'Known 1', 'EXACT SHOP',
      'Test Dining', 'manual'
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-01', -100, 'Known 2', 'EXACT SHOP',
      'Test Dining', 'manual'
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-01', -100, 'Mixed 1', 'MIXED SHOP',
      'Test Dining', 'manual'
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-01', -100, 'Mixed 2', 'MIXED SHOP',
      'Test Groceries', 'manual'
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-01', -100, 'Single', 'SINGLE SHOP',
      'Test Dining', 'manual'
    );
insert into transactions (account_id, date, amount_cents, memo, description, category, source)
  values
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-02', -100, 'Owner wins', 'EXACT SHOP',
      'Test Groceries', 'simplefin'
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-02', -100, 'Single history', 'SINGLE SHOP',
      null, 'simplefin'
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-02', -100, 'Unknown merchant',
      'UNKNOWN SHOP', null, 'simplefin'
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-02', -100, 'Ambiguous', 'MIXED SHOP', null,
      'simplefin'
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-02', 100, 'Different direction',
      'EXACT SHOP', null, 'simplefin'
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-03', -100, 'New conflict', 'EXACT SHOP',
      null, 'simplefin'
    );
do $$
begin
  assert(select category from transactions where memo = 'Owner wins') = 'Test Groceries';
  assert not exists(
    select 1
    from transactions
    where memo in (
      'Single history', 'Unknown merchant', 'Ambiguous', 'Different direction', 'New conflict'
    )
      and category is not null
  );
end
$$;
insert into transactions (account_id, date, amount_cents, memo, description, category, source)
  values
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-01', -100, 'Safe 1', 'SAFE SHOP',
      'Test Dining', 'manual'
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-01', -100, 'Safe 2', 'SAFE SHOP',
      'Test Dining', 'manual'
    );
insert into transactions (account_id, date, amount_cents, memo, description, source, pending)
  values
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-03', -100, 'Safe inferred', ' safe shop ',
      'simplefin', false
    ),
    (
      'a1000000-0000-4000-8000-000000000001', '2026-10-03', -100, 'Pending unknown',
      'UNKNOWN PENDING', 'simplefin', true
    );
do $$
declare
  aid uuid;
begin
  assert(select category from transactions where memo = 'Safe inferred') = 'Test Dining';
  assert not exists(select 1 from uncategorized_transactions where memo = 'Pending unknown');
  update transactions set pending = false where memo = 'Pending unknown';
  assert exists(select 1 from uncategorized_transactions where memo = 'Pending unknown');
  update transactions set category = null where memo = 'Safe inferred';
  delete from transactions where memo = 'Safe inferred';
  select id
  into aid
  from archive
  where table_name = 'transactions' and row ->> 'memo' = 'Safe inferred';
  perform restore_archived(aid);
  assert(select category from transactions where memo = 'Safe inferred') is null,
    'restore was recategorized';
end
$$;
reset role;
set role mcp_reader;
do $$
begin
  assert exists(select 1 from uncategorized_transactions where memo = 'Blank purchase'),
    'MCP reader cannot read attention view';
  assert not has_table_privilege(current_user, 'transactions', 'UPDATE');
end
$$;
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$
begin
  assert not exists(select 1 from uncategorized_transactions), 'view bypassed owner RLS';
end
$$;
rollback;

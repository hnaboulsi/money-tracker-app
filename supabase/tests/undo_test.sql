\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values
    ('27000000-0000-4000-8000-000000000001', 'Undo test', 'checking'),
    ('27000000-0000-4000-8000-000000000003', 'Undo card test', 'credit');
insert into transactions (id, account_id, date, amount_cents, memo, note, category, source)
  values
    (
      '28000000-0000-4000-8000-000000000001', '27000000-0000-4000-8000-000000000001', '2026-10-01',
      -100, 'One', 'keep', 'Food', 'simplefin'
    ),
    (
      '28000000-0000-4000-8000-000000000002', '27000000-0000-4000-8000-000000000001', '2026-10-01',
      -200, 'Two', null, 'Food', 'simplefin'
    ),
    (
      '28000000-0000-4000-8000-000000000003', '27000000-0000-4000-8000-000000000003', '2026-10-01',
      10000, 'Old', null, null, 'manual'
    ),
    (
      '28000000-0000-4000-8000-000000000004', '27000000-0000-4000-8000-000000000001', '2026-10-01',
      -50, 'Delete me', null, null, 'simplefin'
    );
do $$
declare
  ids uuid[] := array[
    '28000000-0000-4000-8000-000000000001', '28000000-0000-4000-8000-000000000002'
  ]::uuid[];
  log uuid;
  redo uuid;
  r jsonb;
begin
  -- Bulk actions log no applied values, so they are a record but cannot be undone.
  perform bulk_transaction_action(ids, 'category', 'Travel');
  select id
  into log
  from change_log
  where tool = 'bulk_transaction_action' and args ->> 'action' = 'category';
  update transactions set note = 'later' where id = ids[1];
  begin
    perform undo_logged_change(log);
    raise exception 'unsupported bulk undo accepted';
  exception
    when raise_exception then
      if sqlerrm = 'unsupported bulk undo accepted' then
        raise;
      end if;
      assert sqlerrm like 'This write was logged but does not have safe undo support%',
        'unsupported bulk undo was not refused';
  end;
  assert(select category = 'Travel' and note = 'later' from transactions where id = ids[1]),
    'later category edit was altered';
  perform bulk_transaction_action(ids, 'tags', null, array['x']);
  select id
  into log
  from change_log
  where tool = 'bulk_transaction_action' and args ->> 'action' = 'tags';
  begin
    perform undo_logged_change(log);
    raise exception 'unsupported tag undo accepted';
  exception
    when raise_exception then
      if sqlerrm = 'unsupported tag undo accepted' then
        raise;
      end if;
      assert sqlerrm like 'This write was logged but does not have safe undo support%',
        'unsupported tag undo was not refused';
  end;
  insert into change_log (tool, args, summary, status)
    values ('bulk_transaction_action', '{"action":"review"}', 'Review log', 'applied')
    returning id into log;
  begin
    perform undo_logged_change(log);
    raise exception 'unsupported review undo accepted';
  exception
    when raise_exception then
      if sqlerrm = 'unsupported review undo accepted' then
        raise;
      end if;
      assert sqlerrm like 'This write was logged but does not have safe undo support%',
        'unsupported review undo was not refused';
  end;

  -- Deletes are restored from Archive, not by editing transaction fields.
  perform bulk_transaction_action(
    array['28000000-0000-4000-8000-000000000004']::uuid[], 'delete', null, null, 'add', true
  );
  select id
  into log
  from change_log
  where tool = 'bulk_transaction_action' and args ->> 'action' = 'delete';
  begin
    perform undo_logged_change(log);
    raise exception 'delete undo accepted';
  exception
    when raise_exception then
      if sqlerrm = 'delete undo accepted' then
        raise;
      end if;
      assert sqlerrm like 'That change deleted rows%', 'delete undo did not direct to restore';
  end;
  begin
    perform undo_logged_change('00000000-0000-4000-8000-0000000000aa');
    raise exception 'missing log accepted';
  exception
    when raise_exception then
      if sqlerrm = 'missing log accepted' then
        raise;
      end if;
      assert sqlerrm like 'No logged change%', 'missing log was not rejected clearly';
  end;

  -- Any other log without applied values is refused too.
  insert into change_log (tool, args, summary, status, before)
    values (
      'edit_transaction', jsonb_build_object('id', ids[1], 'note', 'changed'), 't', 'applied',
      (select to_jsonb(t) from transactions t where id = ids[1])
    )
    returning id
    into log;
  update transactions set note = 'changed' where id = ids[1];
  begin
    perform undo_logged_change(log);
    raise exception 'unsupported edit undo accepted';
  exception
    when raise_exception then
      if sqlerrm = 'unsupported edit undo accepted' then
        raise;
      end if;
      assert sqlerrm like 'This write was logged but does not have safe undo support%',
        'unsupported edit undo was not refused';
  end;
  insert into change_log (tool, args, summary, status)
    values (
      'bulk_edit_transactions',
      jsonb_build_object(
        'changes',
          jsonb_build_array(
            jsonb_build_object(
              'id', ids[1], 'memo', 'New', 'before', jsonb_build_object('memo', 'One')
            )
          )
      ),
      't',
      'applied'
    )
    returning id into log;
  update transactions set memo = 'New' where id = ids[1];
  begin
    perform undo_logged_change(log);
    raise exception 'unsupported bulk edit undo accepted';
  exception
    when raise_exception then
      if sqlerrm = 'unsupported bulk edit undo accepted' then
        raise;
      end if;
      assert sqlerrm like 'This write was logged but does not have safe undo support%',
        'unsupported bulk edit undo was not refused';
  end;
  insert into change_log (tool, args, summary, status)
    values ('edit_transaction', '{}', 't', 'pending')
    returning id into log;
  begin
    perform undo_logged_change(log);
    raise exception 'pending undo accepted';
  exception
    when raise_exception then
      if sqlerrm = 'pending undo accepted' then
        raise;
      end if;
      assert sqlerrm like 'That change was never applied', 'pending undo was not rejected';
  end;
  update transactions set tags = '{}' where id = ids[1];

  -- The current writer records actual post-trigger values and compares only touched fields.
  r := edit_transactions_now(
    '[{"id":"28000000-0000-4000-8000-000000000001","note":"hello","add_tags":["flagged"]}]'
  );
  log := (r ->> 'log')::uuid;
  assert(
    select args -> 'changes' -> 0 -> 'after' ->> 'note' = 'hello' from change_log where id = log
  ),
    'actual note value was not recorded';
  update transactions set category = 'Later category' where id = ids[1];
  assert undo_logged_change(log) = 1;
  assert(
    select note = 'changed' and category = 'Later category' and tags = '{}'
    from transactions
    where id = ids[1]
  ),
    'undo overwrote an unrelated field';
  select id into redo from change_log where tool = 'undo_change' and args ->> 'undid' = log::text;
  assert undo_logged_change(redo) = 1, 'undo of an undo failed';
  assert(
    select note = 'hello' and category = 'Later category' and tags = array['flagged']
    from transactions
    where id = ids[1]
  ),
    'undoing undo failed';

  -- A before trigger can classify a card payment; those actual values are part of the undo record.
  r := edit_transactions_now(
    '[{"id":"28000000-0000-4000-8000-000000000003","memo":"Payment Thank You"}]'
  );
  log := (r ->> 'log')::uuid;
  assert(
    select spending_type = 'transfer' and category = 'Transfer:Credit Card Payment'
    from transactions
    where id = '28000000-0000-4000-8000-000000000003'
  ),
    'payment trigger did not classify';
  assert(
    select args -> 'changes' -> 0 -> 'after' ->> 'spending_type' = 'transfer'
      and args -> 'changes' -> 0 -> 'before' ? 'spending_type'
    from change_log
    where id = log
  ),
    'trigger effects were not logged';
  assert undo_logged_change(log) = 1, 'payment trigger edit was not undone';
  assert(
    select memo = 'Old' and spending_type = 'auto' and category is null
    from transactions
    where id = '28000000-0000-4000-8000-000000000003'
  ),
    'payment trigger fields were not restored';

  -- A -> B -> C rejects the stale undo, then reverses cleanly in order.
  update transactions set category = 'Food' where id = ids[2];
  r := edit_transactions_now('[{"id":"28000000-0000-4000-8000-000000000002","category":"Travel"}]');
  log := (r ->> 'log')::uuid;
  redo := (
    edit_transactions_now(
      '[{"id":"28000000-0000-4000-8000-000000000002","category":"Other"}]'
    ) ->> 'log'
  )::uuid;
  begin
    perform undo_logged_change(log);
    raise exception 'stale undo accepted';
  exception
    when raise_exception then
      if sqlerrm = 'stale undo accepted' then
        raise;
      end if;
      assert sqlerrm like 'Undo refused:%', 'stale undo was not refused';
  end;
  assert(select category = 'Other' from transactions where id = ids[2]),
    'newer category edit was lost';
  assert undo_logged_change(redo) = 1, 'first category reversal failed';
  assert(select category = 'Travel' from transactions where id = ids[2]),
    'first category value was not restored';
  assert undo_logged_change(log) = 1, 'second category reversal failed';
  assert(select category = 'Food' from transactions where id = ids[2]),
    'second category value was not restored';

  -- A conflict in one row rolls back the whole batch.
  r := edit_transactions_now(
    '[{"id":"28000000-0000-4000-8000-000000000001","note":"batch one"},{"id":"28000000-0000-4000-8000-000000000002","note":"batch two"}]'
  );
  log := (r ->> 'log')::uuid;
  update transactions set note = 'later conflict' where id = ids[2];
  begin
    perform undo_logged_change(log);
    raise exception 'conflicted batch undo accepted';
  exception
    when raise_exception then
      if sqlerrm = 'conflicted batch undo accepted' then
        raise;
      end if;
      assert sqlerrm like 'Undo refused:%', 'conflicting batch undo was not refused';
  end;
  assert(select note = 'batch one' from transactions where id = ids[1]),
    'partial reversal survived a conflict';
  assert(select note = 'later conflict' from transactions where id = ids[2]),
    'later batch edit was overwritten';
end
$$;
rollback;

-- Undoing a category merge puts the old category back.
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  a uuid;
  t uuid;
  log uuid;
begin
  insert into accounts (name, kind) values ('Merge undo fixture', 'checking') returning id into a;
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (a, '2026-09-10', -1200, 'Market', 'Groceries')
    returning id into t;
  perform rename_category_tree('Groceries', 'Food & Dining', true);
  assert(select category = 'Food & Dining' from transactions where id = t);
  select id into log from change_log where tool = 'category_move' order by created_at desc limit 1;
  perform undo_logged_change(log);
  assert(select category = 'Groceries' from transactions where id = t), 'merge undone';
end
$$;
rollback;
\echo 'undo tests passed'

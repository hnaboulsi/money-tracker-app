\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into subscriptions (id, name, amount_cents, interval)
  values
    ('15000000-0000-4000-8000-000000000001', 'Monthly test', 999, 'monthly'),
    ('15000000-0000-4000-8000-000000000002', 'Annual test', 12000, 'yearly');
do $$
begin
  assert(
    select sum(amount_cents * case when interval = 'monthly' then 12 else 1 end) from subscriptions
  ) = 23988,
    'billing total incorrect';
  begin
    insert into subscriptions (name, amount_cents, interval) values ('Negative', -1, 'monthly');
    raise exception 'negative price allowed';
  exception
    when check_violation then
      null;
  end;
  begin
    insert into subscriptions (name, amount_cents, interval) values ('Bad interval', 10, 'weekly');
    raise exception 'invalid billing allowed';
  exception
    when check_violation then
      null;
  end;
  begin
    insert into subscriptions (name, amount_cents, interval) values (' ', 0, 'monthly');
    raise exception 'blank name allowed';
  exception
    when check_violation then
      null;
  end;
end
$$;
update subscriptions
  set name = 'Edited subscription', amount_cents = 0
  where id = '15000000-0000-4000-8000-000000000001';
delete from subscriptions where id = '15000000-0000-4000-8000-000000000001';
do $$
declare
  archived uuid;
begin
  select id
  into archived
  from archive
  where table_name = 'subscriptions' and row ->> 'id' = '15000000-0000-4000-8000-000000000001';
  assert archived is not null, 'removed subscription not archived';
  perform restore_archived(archived);
  assert(
    select name = 'Edited subscription' and amount_cents = 0
    from subscriptions
    where id = '15000000-0000-4000-8000-000000000001'
  ),
    'restore lost changes';
end
$$;
do $$
declare
  change_id uuid;
  result uuid;
  archived uuid;
begin
  insert into change_log (tool, args, summary)
    values (
      'save_subscription', '{"name":"MCP test","amount_cents":499,"interval":"monthly"}',
      'MCP subscription'
    )
    returning id into change_id;
  result = apply_record_change(change_id);
  assert apply_record_change(change_id) = result, 'MCP retry changed result';
  assert(select count(*) from subscriptions where name = 'MCP test') = 1, 'MCP create duplicated';
  insert into change_log (tool, args, summary, before)
    select
      'save_subscription',
      jsonb_build_object('id', id, 'name', 'MCP edited', 'amount_cents', 0, 'interval', 'yearly'),
      'Edit',
      to_jsonb(s)
    from subscriptions s
    where id = result
    returning id
    into change_id;
  perform apply_record_change(change_id);
  assert(
    select amount_cents = 0 and interval = 'yearly' and name = 'MCP edited'
    from subscriptions
    where id = result
  ),
    'MCP update lost zero or billing';
  insert into change_log (tool, args, summary, before)
    select
      'save_subscription',
      jsonb_build_object('id', id, 'name', 'Stale', 'amount_cents', 20, 'interval', 'monthly'),
      'Stale',
      to_jsonb(s)
    from subscriptions s
    where id = result
    returning id
    into change_id;
  update subscriptions set name = 'Changed after preview' where id = result;
  begin
    perform apply_record_change(change_id);
    raise exception 'stale save succeeded';
  exception
    when raise_exception then
      assert sqlerrm like 'Record changed%', 'wrong stale error';
  end;
  insert into change_log (tool, args, summary, before)
    select
      'delete_row',
      jsonb_build_object('table', 'subscriptions', 'id', id),
      'Delete',
      to_jsonb(s)
    from subscriptions s
    where id = result
    returning id
    into change_id;
  perform apply_record_change(change_id);
  assert not exists(select 1 from subscriptions where id = result), 'MCP delete did not remove';
  select id
  into archived
  from archive
  where table_name = 'subscriptions' and row ->> 'id' = result::text;
  insert into change_log (tool, args, summary)
    values ('restore_archived', jsonb_build_object('archive_id', archived), 'Restore')
    returning id into change_id;
  perform apply_record_change(change_id);
  assert exists(select 1 from subscriptions where id = result), 'MCP restore failed';
end
$$;
set request.jwt.claim.sub = '00000000-0000-4000-8000-000000000099';
do $$
begin
  assert(select count(*) from subscriptions) = 0, 'another user can read subscriptions';
  begin
    insert into subscriptions (name, amount_cents, interval) values ('Not owner', 10, 'monthly');
    raise exception 'another user inserted subscription';
  exception
    when insufficient_privilege then
      null;
  end;
  update subscriptions set amount_cents = 900;
  delete from subscriptions;
end
$$;
reset role;
set role anon;
do $$
begin
  begin
    perform 1 from subscriptions;
    raise exception 'anonymous read allowed';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    insert into subscriptions (name, amount_cents, interval) values ('Anonymous', 10, 'monthly');
    raise exception 'anonymous insert allowed';
  exception
    when insufficient_privilege then
      null;
  end;
end
$$;
rollback;
\echo 'manual subscription tests passed'

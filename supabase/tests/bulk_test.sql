\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('25000000-0000-4000-8000-000000000001', 'Bulk test', 'checking');
insert into transactions (id, account_id, date, amount_cents, memo, source)
  values
    (
      '26000000-0000-4000-8000-000000000001', '25000000-0000-4000-8000-000000000001', '2026-10-01',
      -100, 'One', 'simplefin'
    ),
    (
      '26000000-0000-4000-8000-000000000002', '25000000-0000-4000-8000-000000000001', '2026-10-01',
      -200, 'Two', 'simplefin'
    );
do $$
declare
  ids uuid[] := array[
    '26000000-0000-4000-8000-000000000001', '26000000-0000-4000-8000-000000000002'
  ]::uuid[];
  aid uuid;
  total bigint;
begin
  select sum(amount_cents) into total from transactions where id = any(ids);
  perform bulk_transaction_action(ids, 'category', 'Food');
  assert(select bool_and(category = 'Food') from transactions where id = any(ids));
  perform bulk_transaction_action(ids, 'tags', null, array['Work', 'work', ' Travel ']);
  assert(select bool_and(tags = array['Work', 'Travel']) from transactions where id = any(ids)),
    (select string_agg(tags::text, ', ') from transactions where id = any(ids));
  perform bulk_transaction_action(ids, 'tags', null, array['travel'], 'remove');
  assert(select bool_and(tags = array['Work']) from transactions where id = any(ids));
  perform bulk_transaction_action(ids, 'tags', null, array['New'], 'replace');
  assert(select bool_and(tags = array['New']) from transactions where id = any(ids));
  perform bulk_transaction_action(ids, 'tags', null, '{}', 'replace');
  assert(select bool_and(cardinality(tags) = 0) from transactions where id = any(ids));
  update transactions
    set tags = array(select 'Tag ' || i from generate_series(1, 20) i)
    where id = ids[2];
  begin
    perform bulk_transaction_action(ids, 'tags', null, array['Overflow']);
    raise exception 'tag limit accepted';
  exception
    when check_violation then
      null;
  end;
  assert(select cardinality(tags) = 0 from transactions where id = ids[1]),
    'tag failure partially updated batch';
  perform bulk_transaction_action(ids, 'tags', null, '{}', 'replace');
  begin
    perform bulk_transaction_action(
      ids || '26000000-0000-4000-8000-000000000099'::uuid, 'category', 'Wrong'
    );
    raise exception 'missing row accepted';
  exception
    when raise_exception then
      if sqlerrm = 'missing row accepted' then
        raise;
      end if;
  end;
  assert(select bool_and(category = 'Food') from transactions where id = any(ids));
  begin
    perform bulk_transaction_action(ids, 'delete');
    raise exception 'unconfirmed delete accepted';
  exception
    when raise_exception then
      if sqlerrm = 'unconfirmed delete accepted' then
        raise;
      end if;
  end;
  insert into people (name) values ('Bulk person') returning id into aid;
  insert into ious (person_id, transaction_id, amount_cents, date, memo)
    values (aid, ids[2], 100, '2026-10-01', 'protected');
  begin
    perform bulk_transaction_action(ids, 'delete', null, null, 'add', true);
    raise exception 'linked delete accepted';
  exception
    when foreign_key_violation then
      null;
  end;
  assert(select count(*) from transactions where id = any(ids)) = 2, 'batch partially deleted';
  assert not exists(
    select 1 from archive where table_name = 'transactions' and row ->> 'id' = any(ids::text[])
  ),
    'failed batch archived a row';
  delete from ious where transaction_id = ids[2];
  perform bulk_transaction_action(ids, 'tags', null, array['Preserved']);
  assert(select sum(amount_cents) from transactions where id = any(ids)) = total,
    'bulk metadata changed money';
  perform bulk_transaction_action(ids, 'delete', null, null, 'add', true);
  assert not exists(select 1 from transactions where id = any(ids));
  for aid in
    select id from archive where table_name = 'transactions' and row ->> 'id' = any(ids::text[])
  loop
    perform restore_archived(aid);
  end loop;
  assert(select count(*) from transactions where id = any(ids)) = 2;
  assert(select bool_and(tags = array['Preserved']) from transactions where id = any(ids));
  assert exists(
    select 1
    from change_log
    where tool = 'bulk_transaction_action'
      and status = 'applied'
      and jsonb_array_length("before") = 2
  );
end
$$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$
begin
  begin
    perform bulk_transaction_action(
      array['26000000-0000-4000-8000-000000000001']::uuid[], 'category', 'Food'
    );
    raise exception 'nonowner can write';
  exception
    when raise_exception then
      if sqlerrm = 'nonowner can write' then
        raise;
      end if;
  end;
end
$$;
reset role;
set role mcp_reader;
do $$
begin
  begin
    perform bulk_transaction_action(
      array['26000000-0000-4000-8000-000000000001']::uuid[], 'category', 'Food'
    );
    raise exception 'reader can write';
  exception
    when insufficient_privilege then
      null;
  end;
end
$$;
rollback;
\echo 'bulk transaction tests passed'

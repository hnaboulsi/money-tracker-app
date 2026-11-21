\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into people (id, name) values ('42000000-0000-4000-8000-000000000001', 'Deletion fixture');
insert into ious (id, person_id, amount_cents, date)
  values (
    '43000000-0000-4000-8000-000000000001', '42000000-0000-4000-8000-000000000001', 1200,
    '2026-09-10'
  );
delete from ious where id = '43000000-0000-4000-8000-000000000001';
do $$
begin
  assert not exists(select 1 from person_balances where name = 'Deletion fixture'),
    'deletion left settled ghost';
  assert exists(select 1 from archive where row ->> 'id' = '43000000-0000-4000-8000-000000000001'),
    'deleted IOU not archived';
end
$$;
select restore_archived(
  (select id from archive where row ->> 'id' = '43000000-0000-4000-8000-000000000001')
) \g /dev/null
select settle_person('42000000-0000-4000-8000-000000000001', '2026-09-10') \g /dev/null
do $$
begin
  assert exists(
    select 1
    from person_balances
    where name = 'Deletion fixture' and balance_cents = 0 and settled_at is not null
  ),
    'explicit settlement missing';
end
$$;
insert into ious (person_id, amount_cents, date)
  values ('42000000-0000-4000-8000-000000000001', 300, '2026-09-11');
do $$
begin
  assert(select settled_at is null from person_balances where name = 'Deletion fixture'),
    'new debt still marked settled';
end
$$;

-- MCP settlement uses the same explicit action, with a stale-balance check.
do $$
declare
  d uuid;
begin
  insert into change_log (tool, args, summary)
    values (
      'settle_person',
      '{"person_id":"42000000-0000-4000-8000-000000000001","date":"2026-09-11","expected_balance":300}',
      'Explicit settlement'
    )
    returning id into d;
  perform apply_review_change(d);
  assert(
    select balance_cents = 0 and settled_at is not null
    from person_balances
    where id = '42000000-0000-4000-8000-000000000001'
  ),
    'MCP settlement failed';
end
$$;

-- Opaque feed IDs prevent resurrection, even without the archived record.
insert into transactions (id, account_id, date, amount_cents, memo, source, source_id)
  values (
    '22000000-0000-4000-8000-000000000001', '10000000-0000-0000-0000-000000000001', '2026-09-10',
    -200, 'delete sync fixture', 'simplefin', 'deleted-feed-id'
  );
delete from transactions where id = '22000000-0000-4000-8000-000000000001';
insert into transactions (account_id, date, amount_cents, memo, source, source_id)
  values (
    '10000000-0000-0000-0000-000000000001', '2026-09-10', -200, 'should not reappear', 'simplefin',
    'deleted-feed-id'
  );
do $$
begin
  assert not exists(select 1 from transactions where source_id = 'deleted-feed-id'),
    'sync resurrected deletion';
end
$$;
select restore_archived(
  (select id from archive where row ->> 'id' = '22000000-0000-4000-8000-000000000001')
) \g /dev/null
do $$
begin
  assert exists(select 1 from transactions where source_id = 'deleted-feed-id'),
    'restore blocked by tombstone';
  assert not exists(
    select 1
    from deleted_sources
    where source_hash = encode(sha256(convert_to('deleted-feed-id', 'UTF8')), 'hex')
  ),
    'restore left tombstone';
end
$$;
delete from transactions where source_id = 'deleted-feed-id';
reset role;
update archive
  set archived_at = now() - interval '31 days'
  where row ->> 'source_id' = 'deleted-feed-id';
set role authenticated;

-- the archive never expires: a 31-day-old row is still there
do $$
begin
  assert exists(select 1 from archive where row ->> 'source_id' = 'deleted-feed-id'),
    'old archive row kept';
  assert exists(
    select 1
    from deleted_sources
    where source_hash = encode(sha256(convert_to('deleted-feed-id', 'UTF8')), 'hex')
  ),
    'purge lost deletion marker';
end
$$;

-- Inquiry batches expand bureau records and repeat imports do not duplicate them.
select add_inquiries(
  '[{"date":"2023-03-15","bureau":"experian","card_name":"Harbor Credit Union"},{"date":"2023-03-15","bureau":"transunion","card_name":"Harbor Credit Union"},{"date":"2023-03-15","bureau":"equifax","card_name":"Harbor Credit Union"}]'
) \g /dev/null
select add_inquiries(
  '[{"date":"2023-03-15","bureau":"experian","card_name":"Harbor Credit Union"}]'
) \g /dev/null
do $$
begin
  assert(
    select count(*) from inquiries where card_name = 'Harbor Credit Union' and date = '2023-03-15'
  ) = 3,
    'inquiry import duplicated or lost bureau';
end
$$;

-- Different card applications on the same date/bureau remain distinct.
insert into cards (id, name)
  values
    ('72000000-0000-4000-8000-000000000001', 'Inquiry fixture A'),
    ('72000000-0000-4000-8000-000000000002', 'Inquiry fixture B');
select add_inquiries(
  '[{"date":"2025-08-01","bureau":"experian","card_name":"Same lender","card_id":"72000000-0000-4000-8000-000000000001"},{"date":"2025-08-01","bureau":"experian","card_name":"Same lender","card_id":"72000000-0000-4000-8000-000000000002"}]'
) \g /dev/null
do $$
begin
  assert(select count(*) from inquiries where card_name = 'Same lender') = 2,
    'different card applications were merged';
end
$$;

-- Unknown fees, dates and history survive the same confirmation path as other writes.
do $$
declare
  d uuid;
  c uuid;
  p uuid;
  before_row jsonb;
begin
  insert into change_log (tool, args, summary)
    values (
      'save_card',
      '{"name":"Info card fixture","annual_fee_cents":null,"open_date":"2023-06-01","memo":"Opened before tracking started"}',
      'card'
    )
    returning id into d;
  c := apply_review_change(d);
  assert(
    select annual_fee_cents is null
      and open_date = '2023-06-01'
      and memo = 'Opened before tracking started'
    from cards
    where id = c
  ),
    'card metadata lost';
  insert into change_log (tool, args, summary)
    values (
      'save_card_benefit',
      jsonb_build_object(
        'card_id', c, 'name', 'Merchant benefit', 'amount_cents', 4000, 'period', 'quarterly',
        'resets', 'calendar', 'memo', 'Enrollment required; example terms'
      ),
      'credit'
    )
    returning id into d;
  perform apply_wallet_change(d);
  assert exists(
    select 1 from card_credits where card_id = c and memo = 'Enrollment required; example terms'
  ),
    'credit terms lost';
  insert into change_log (tool, args, summary)
    values (
      'add_inquiries',
      '{"rows":[{"date":"2026-02-10","bureau":"equifax","card_name":"First Bank"}]}', 'inquiry'
    )
    returning id into d;
  perform apply_review_change(d);
  assert exists(select 1 from inquiries where card_name = 'First Bank'), 'MCP inquiry missing';
  insert into points_programs (name, balance, expires_on)
    values ('Snapshot fixture', 2000, '2028-06-01')
    returning id into p;
  select to_jsonb(x) into before_row from points_programs x where id = p;
  insert into change_log (tool, args, summary)
    values (
      'update_points_balances',
      jsonb_build_object(
        'programs',
          jsonb_build_array(
            jsonb_build_object(
              'id', p, 'program', 'Snapshot fixture', 'balance', 0, 'before', before_row
            ),
            jsonb_build_object('program', 'New snapshot fixture', 'balance', 30000)
          )
      ),
      'points'
    )
    returning id into d;
  perform apply_review_change(d);
  assert(select balance = 0 and expires_on = '2028-06-01' from points_programs where id = p),
    'points reset expiry or lost zero';
  assert exists(
    select 1 from points_programs where name = 'New snapshot fixture' and balance = 30000
  ),
    'new points snapshot missing';
  insert into change_log (tool, args, summary)
    values (
      'update_points_balances',
      jsonb_build_object(
        'programs',
          jsonb_build_array(
            jsonb_build_object(
              'id', p, 'program', 'Snapshot fixture', 'balance', 700, 'before', before_row
            )
          )
      ),
      'stale points'
    )
    returning id into d;
  begin
    perform apply_review_change(d);
    raise exception 'stale points overwrite was allowed';
  exception
    when raise_exception then
      if sqlerrm not like '%changed since it was read%' then
        raise;
      end if;
  end;
  assert(select status from change_log where id = d) = 'pending', 'failed batch consumed';
end
$$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000099';
do $$
begin
  assert not exists(select 1 from deleted_sources), 'stranger sees source IDs';
  begin
    perform add_inquiries('[{"date":"2023-03-15","bureau":"experian","card_name":"stranger"}]');
    raise exception 'stranger wrote inquiry';
  exception
    when insufficient_privilege then
      null;
  end;
end
$$;
reset role;
set role mcp_reader;
do $$
begin
  begin
    perform add_inquiries('[]');
    raise exception 'reader wrote inquiry';
  exception
    when insufficient_privilege then
      null;
  end;
end
$$;
reset role;
rollback;
\echo 'metadata tests passed'

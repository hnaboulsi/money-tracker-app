\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('2c000000-0000-4000-8000-000000000001', 'Log apply', 'checking');
insert into transactions (id, account_id, date, amount_cents, memo, source)
  values (
    '2d000000-0000-4000-8000-000000000001', '2c000000-0000-4000-8000-000000000001', '2026-06-01',
    -300, 'Shop', 'simplefin'
  );
do $$
declare
  n integer;
begin
  -- unknown apply functions are refused
  begin
    perform log_and_apply('drop_everything', 'x', '{}', 'x', null);
    raise exception 'unknown fn accepted';
  exception
    when raise_exception then
      if sqlerrm = 'unknown fn accepted' then
        raise;
      end if;
  end;

  -- a failing apply leaves no log row behind
  select count(*) into n from change_log where summary = 'Will fail';
  begin
    perform log_and_apply(
      'apply_record_change', 'delete_row',
      '{"table":"nope","id":"2d000000-0000-4000-8000-0000000000ff"}'::jsonb, 'Will fail', null
    );
    raise exception 'bad apply accepted';
  exception
    when raise_exception then
      if sqlerrm = 'bad apply accepted' then
        raise;
      end if;
  end;
  assert(select count(*) from change_log where summary = 'Will fail') = n,
    'failed apply left a change';
end
$$;
insert into flights (
  id, date, route, airlines, refs, program, points, cash_cents, refunded_cents, credits_used,
  passengers, memo, needs_review, verified
)
  values (
    '2e000000-0000-4000-8000-000000000001', '2026-06-10', 'DEN-AUS-DEN', 'United', 'XYZ',
    'United miles', 5000, 1135, 0, 'Original credit', 'Me', 'Original note', true, true
  );
do $$
declare
  before_row jsonb;
  args jsonb;
  change uuid;
begin
  select to_jsonb(f)
  into before_row
  from flights f
  where id = '2e000000-0000-4000-8000-000000000001';
  args := (
    before_row - array['cash_cents', 'refunded_cents', 'needs_review', 'verified']
  ) || jsonb_build_object(
    'cash', 11.35, 'refunded', 0, 'memo', 'Updated comment', 'credits_used', '80.50 United credit'
  );
  change := log_and_apply(
    'apply_record_change', 'save_flight', args, 'Flight notes and credits', before_row
  );
  assert(
    select memo = 'Updated comment' and credits_used = '80.50 United credit'
    from flights
    where id = '2e000000-0000-4000-8000-000000000001'
  );
  assert(
    select to_jsonb(f) - array['memo', 'credits_used'] = before_row - array['memo', 'credits_used']
    from flights f
    where id = '2e000000-0000-4000-8000-000000000001'
  ),
    'comment edit changed booking, amounts or flags';
  assert(select status = 'applied' and before = before_row from change_log where id = change),
    'flight edit not logged with original values';
end
$$;

-- cabin: set it, keep it when a later edit leaves it out, clear it with null
do $$
declare
  row jsonb;
begin
  select to_jsonb(f) into row from flights f where id = '2e000000-0000-4000-8000-000000000001';
  perform log_and_apply(
    'apply_record_change',
    'save_flight',
    (
      row - array['cash_cents', 'refunded_cents', 'needs_review', 'verified', 'cabin']
    ) || '{"cash":11.35,"refunded":0,"cabin":"business"}'::jsonb,
    'Cabin',
    row
  );
  assert(select cabin from flights where id = '2e000000-0000-4000-8000-000000000001') = 'business';
  select to_jsonb(f) into row from flights f where id = '2e000000-0000-4000-8000-000000000001';
  perform log_and_apply(
    'apply_record_change',
    'save_flight',
    (
      row - array['cash_cents', 'refunded_cents', 'needs_review', 'verified', 'cabin']
    ) || '{"cash":11.35,"refunded":0,"memo":"kept"}'::jsonb,
    'No cabin key',
    row
  );
  assert(select cabin from flights where id = '2e000000-0000-4000-8000-000000000001') = 'business',
    'edit without cabin cleared it';
  select to_jsonb(f) into row from flights f where id = '2e000000-0000-4000-8000-000000000001';
  perform log_and_apply(
    'apply_record_change',
    'save_flight',
    (
      row - array['cash_cents', 'refunded_cents', 'needs_review', 'verified']
    ) || '{"cash":11.35,"refunded":0,"cabin":null}'::jsonb,
    'Clear cabin',
    row
  );
  assert(select cabin is null from flights where id = '2e000000-0000-4000-8000-000000000001');
end
$$;
rollback;

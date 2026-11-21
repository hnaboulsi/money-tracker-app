\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  cid uuid;
  trip uuid;
  item uuid;
  card uuid;
  benefit uuid;
  baseline jsonb;
  log uuid;
begin
  insert into travel_credits (issuer, kind, amount_cents, expires_on)
    values ('Edits', 'other', 10000, '2027-01-01')
    returning id into cid;
  select to_jsonb(c) into baseline from travel_credits c where id = cid;
  update travel_credits set expires_on = '2028-01-01' where id = cid;
  log := log_and_apply(
    'apply_wallet_change', 'save_travel_credit', jsonb_build_object('id', cid, 'memo', 'new'),
    'Memo', baseline
  );
  assert(select memo = 'new' and expires_on = '2028-01-01' from travel_credits where id = cid),
    'unrelated expiry was lost';
  assert(select before ->> 'expires_on' = '2028-01-01' from change_log where id = log),
    'logged snapshot is stale';
  begin
    perform log_and_apply(
      'apply_wallet_change', 'save_travel_credit',
      jsonb_build_object('id', cid, 'memo', 'overwrite'), 'Conflict', baseline
    );
    raise exception 'conflict accepted';
  exception
    when raise_exception then
      if sqlerrm not like 'This field changed elsewhere:%' then
        raise;
      end if;
  end;
  assert not exists(select 1 from change_log where summary = 'Conflict');
  select to_jsonb(c) into baseline from travel_credits c where id = cid;
  perform log_and_apply(
    'apply_wallet_change', 'save_travel_credit', jsonb_build_object('id', cid, 'expires_on', null),
    'Clear', baseline
  );
  assert(select expires_on is null from travel_credits where id = cid);
  insert into trips (name) values ('Edit trip') returning id into trip;
  select to_jsonb(t) into baseline from trips t where id = trip;
  perform set_trip_transactions(trip, array['20000000-0000-0000-0000-000000000001'::uuid], '{}');
  perform log_and_apply(
    'apply_wallet_change',
    'save_trip',
    jsonb_build_object(
      'id', trip, 'memo', 'new',
      'add_transactions', jsonb_build_array('20000000-0000-0000-0000-000000000002')
    ),
    'Trip',
    baseline
  );
  assert(select cardinality(transaction_ids) = 2 and memo = 'new' from trips where id = trip),
    'trip links lost';
  insert into trip_items (trip_id, kind, title, starts_on)
    values (trip, 'hotel', 'Hotel', '2026-11-01')
    returning id into item;
  select to_jsonb(i) into baseline from trip_items i where id = item;
  update trip_items set address = 'New address' where id = item;
  perform log_and_apply(
    'apply_wallet_change', 'save_trip_item', jsonb_build_object('id', item, 'memo', 'new'), 'Item',
    baseline
  );
  assert(select address = 'New address' and memo = 'new' from trip_items where id = item);
  insert into cards (name) values ('Edit benefit') returning id into card;
  insert into card_credits (card_id, name, amount_cents, period)
    values (card, 'Benefit', 10000, 'annual')
    returning id into benefit;
  select to_jsonb(b) into baseline from card_credits b where id = benefit;
  update card_credits set amount_cents = 20000 where id = benefit;
  perform log_and_apply(
    'apply_wallet_change', 'save_card_benefit', jsonb_build_object('id', benefit, 'memo', 'new'),
    'Benefit', baseline
  );
  assert(select amount_cents = 20000 and memo = 'new' from card_credits where id = benefit);
  begin
    perform log_and_apply(
      'apply_wallet_change', 'save_card_benefit',
      jsonb_build_object('id', benefit, 'amount_cents', 15000), 'Conflict', baseline
    );
    raise exception 'conflict accepted';
  exception
    when raise_exception then
      if sqlerrm not like 'This field changed elsewhere:%' then
        raise;
      end if;
  end;
end
$$;
rollback;
\echo credit edit conflict tests passed
-- Two sessions use these baselines below; same-field edits conflict, different fields survive.
insert into travel_credits (id, issuer, kind, amount_cents)
  values
    ('ae000000-0000-4000-8000-000000000001', 'Same field', 'other', 10000),
    ('ae000000-0000-4000-8000-000000000002', 'Different fields', 'other', 10000);
insert into trips (id, name, transaction_ids)
  values (
    'ae000000-0000-4000-8000-000000000003', 'Concurrent links',
    array['20000000-0000-0000-0000-000000000001'::uuid]
  );

\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into flights (id, date, route, cash_cents)
  values ('4f100000-0000-4000-8000-000000000001', '2026-05-08', 'BOS-LHR', 38000);
do $$
declare
  trip uuid;
  card uuid;
  benefit uuid;
  gift uuid;
  arch uuid;
begin
  -- trips, items and a flight attached through MCP; the flight keeps the rest of its fields
  perform log_and_apply(
    'apply_wallet_change',
    'save_trip',
    jsonb_build_object(
      'name', 'London', 'destination', 'London', 'starts_on', '2026-05-08', 'ends_on', '2026-05-15',
      'transaction_ids', '[]'::jsonb
    ),
    'Trip',
    null
  );
  select id into trip from trips where name = 'London';
  perform log_and_apply(
    'apply_wallet_change',
    'save_trip_item',
    jsonb_build_object(
      'trip_id', trip, 'kind', 'hotel', 'title', 'Riverside Hotel', 'starts_on', '2026-05-08',
      'ends_on', '2026-05-15', 'cash_cents', 90000
    ),
    'Hotel',
    null
  );
  update flights set trip_id = trip where id = '4f100000-0000-4000-8000-000000000001';
  begin
    insert into trip_items (trip_id, kind, title, starts_on, ends_on)
      values (trip, 'car', 'Backwards', '2026-05-10', '2026-05-09');
    raise exception 'end before start accepted';
  exception
    when check_violation then
      null;
  end;

  -- a gift card is one stored value: spending it in parts never exceeds what it holds
  perform log_and_apply(
    'apply_wallet_change',
    'save_travel_credit',
    jsonb_build_object(
      'issuer', 'Bookstore', 'type', 'gift_card', 'kind', 'purchased', 'amount_cents', 8000,
      'cost_cents', 7200, 'restrictions', 'Online only'
    ),
    'Gift card',
    null
  );
  select id into gift from travel_credits where issuer = 'Bookstore';
  perform log_and_apply(
    'apply_wallet_change', 'record_credit_use',
    jsonb_build_object('credit_id', gift, 'amount_cents', 3000, 'trip_id', trip), 'Use', null
  );
  assert(
    select remaining_cents = 5000 and type = 'gift_card' and restrictions = 'Online only'
    from travel_credit_status
    where id = gift
  ),
    'gift card balance or fields wrong';
  begin
    insert into travel_credit_uses (credit_id, amount_cents) values (gift, 5001);
    set constraints travel_credit_balance immediate;
    raise exception 'overspend accepted';
  exception
    when raise_exception then
      if sqlerrm = 'overspend accepted' then
        raise;
      end if;
  end;

  -- card benefits stay recurring and separate
  insert into cards (name) values ('Travel Card') returning id into card;
  perform log_and_apply(
    'apply_wallet_change',
    'save_card_benefit',
    jsonb_build_object(
      'card_id', card, 'name', 'Luggage credit', 'amount_cents', 12000, 'period', 'annual'
    ),
    'Benefit',
    null
  );
  select id into benefit from card_credits where card_id = card;
  perform log_and_apply(
    'apply_wallet_change', 'record_benefit_use',
    jsonb_build_object('credit_id', benefit, 'date', '2026-03-01', 'amount_cents', 3500),
    'Benefit use', null
  );
  assert(select count(*) = 1 from credit_uses where credit_id = benefit), 'benefit use not saved';

  -- deleting the trip snapshots its itinerary and links, leaves the flight and the credit use in place
  perform log_and_apply(
    'apply_wallet_change', 'delete_trip', jsonb_build_object('id', trip), 'Delete trip', null
  );
  assert(select trip_id is null from flights where id = '4f100000-0000-4000-8000-000000000001'),
    'flight should stay, unlinked';
  assert(select count(*) = 1 from travel_credit_uses where credit_id = gift),
    'credit use should stay';
  assert(select count(*) = 1 from archive where table_name = 'trip_items'), 'item not archived';
  select id into arch from archive where table_name = 'trips' and row ->> 'id' = trip::text;
  insert into trips (id, name, destination)
    values ('4f100000-0000-4000-8000-0000000000bb', 'Different trip', 'Elsewhere');
  update flights
    set trip_id = '4f100000-0000-4000-8000-0000000000bb'
    where id = '4f100000-0000-4000-8000-000000000001';
  begin
    perform restore_archived(arch);
    raise exception 'trip restored over a later link';
  exception
    when raise_exception then
      if sqlerrm = 'trip restored over a later link' then
        raise;
      end if;
      assert sqlerrm like 'Saved trip flight%';
  end;
  assert not exists(select 1 from trips where id = trip), 'failed restore left a partial trip';
  assert not exists(select 1 from trip_items where trip_id = trip),
    'failed restore left a partial itinerary';
  assert(
    select trip_id = '4f100000-0000-4000-8000-0000000000bb'
    from flights
    where id = '4f100000-0000-4000-8000-000000000001'
  ),
    'conflict overwrote a later flight edit';
  update flights set trip_id = null where id = '4f100000-0000-4000-8000-000000000001';
  perform restore_archived(arch);
  assert(
    select count(*) = 1 and min(title) = 'Riverside Hotel' from trip_items where trip_id = trip
  ),
    'exact itinerary not restored';
  assert(select trip_id = trip from flights where id = '4f100000-0000-4000-8000-000000000001'),
    'flight link not restored';
  assert(select trip_id = trip from travel_credit_uses where credit_id = gift),
    'credit use link not restored';
  assert not exists(
    select 1 from archive where table_name = 'trip_items' and row ->> 'trip_id' = trip::text
  ),
    'restored itinerary archive entries not consumed';
end
$$;
rollback;
\echo wallet and trips tests passed

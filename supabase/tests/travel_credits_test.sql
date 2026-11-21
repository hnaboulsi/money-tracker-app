\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into flights (id, date, route, status, cash_cents, refunded_cents)
  values
    ('4f000000-0000-4000-8000-000000000001', '2026-04-12', 'BOS-ORD-DEN', 'cancelled', 6000, 0),
    ('4f000000-0000-4000-8000-000000000002', '2026-07-10', 'DEN-AUS-DEN', 'flown', 1135, 0);
do $$
declare
  credit uuid;
  row jsonb;
begin
  -- a cancellation credit from one booking, issued by a different company than the portal it was bought through
  perform log_and_apply(
    'apply_wallet_change',
    'save_travel_credit',
    jsonb_build_object(
      'issuer', 'Delta', 'kind', 'cancellation', 'amount_cents', 20050, 'expires_on', '2027-03-01',
      'from_flight_id', '4f000000-0000-4000-8000-000000000001', 'document', '0061234567890',
      'cost_cents', 9000
    ),
    'Delta eCredit',
    null
  );
  select id into credit from travel_credits where document = '0061234567890';
  perform log_and_apply(
    'apply_wallet_change',
    'record_credit_use',
    jsonb_build_object(
      'credit_id', credit, 'flight_id', '4f000000-0000-4000-8000-000000000002',
      'amount_cents', 20000, 'used_on', '2026-04-20'
    ),
    'Use',
    null
  );
  assert(select remaining_cents from travel_credit_status where id = credit) = 50,
    'remaining should be $0.50';
  assert(
    select count(*)
    from change_log
    where tool in ('save_travel_credit', 'record_credit_use') and status = 'applied'
  ) = 2,
    'credit writes are logged';

  -- spending more than the credit holds is refused when the transaction commits
  begin
    insert into travel_credit_uses (credit_id, amount_cents) values (credit, 51);
    set constraints travel_credit_balance immediate;
    raise exception 'overspend accepted';
  exception
    when raise_exception then
      if sqlerrm = 'overspend accepted' then
        raise;
      end if;
  end;

  -- MCP save_flight: fare, my cost, kind and rebooked_from are set, and kept when a later edit leaves them out
  select to_jsonb(f) into row from flights f where id = '4f000000-0000-4000-8000-000000000002';
  perform log_and_apply(
    'apply_record_change',
    'save_flight',
    (
      row - array[
        'cash_cents', 'refunded_cents', 'needs_review', 'verified', 'fare_cents', 'my_cost_cents'
      ]
    ) || '{"cash":11.35,"refunded":0,"fare":210.45,"extras":30,"my_cost":11.35,"rebooked_from":"4f000000-0000-4000-8000-000000000001"}'::jsonb,
    'Fare',
    row
  );
  select to_jsonb(f) into row from flights f where id = '4f000000-0000-4000-8000-000000000002';
  perform log_and_apply(
    'apply_record_change',
    'save_flight',
    (
      row - array[
        'cash_cents', 'refunded_cents', 'needs_review', 'verified', 'fare_cents', 'extras_cents',
        'my_cost_cents', 'rebooked_from', 'kind'
      ]
    ) || '{"cash":11.35,"refunded":0,"memo":"later edit"}'::jsonb,
    'Memo only',
    row
  );
  assert(select cost_cents from travel_credits where id = credit) = 9000, 'credit cost not saved';
  assert(
    select fare_cents = 21045
      and extras_cents = 3000
      and my_cost_cents = 1135
      and kind = 'flight'
      and rebooked_from = '4f000000-0000-4000-8000-000000000001'
    from flights
    where id = '4f000000-0000-4000-8000-000000000002'
  ),
    'flight fields lost on edit';
end
$$;
rollback;
\echo travel credit tests passed

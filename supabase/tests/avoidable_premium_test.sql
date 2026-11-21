\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  cid uuid;
  uid uuid;
  plain uuid;
begin
  insert into travel_credits (issuer, kind, amount_cents)
    values ('Premium', 'other', 10000)
    returning id into cid;

  -- record_credit_use stores the estimate, and it may exceed the use (the premium can include cash)
  perform log_and_apply(
    'apply_wallet_change', 'record_credit_use',
    jsonb_build_object('credit_id', cid, 'amount_cents', 3000, 'avoidable_premium_cents', 5000),
    'Use', null
  );
  select id into uid from travel_credit_uses where credit_id = cid;
  assert(select avoidable_premium_cents = 5000 from travel_credit_uses where id = uid),
    'premium not stored';
  perform log_and_apply(
    'apply_wallet_change', 'record_credit_use',
    jsonb_build_object('credit_id', cid, 'amount_cents', 100), 'Plain', null
  );
  select id into plain from travel_credit_uses where credit_id = cid and id <> uid;
  assert(select avoidable_premium_cents is null from travel_credit_uses where id = plain),
    'unset premium must stay null';

  -- the premium never changes what is left on the credit
  assert(select remaining_cents = 6900 from travel_credit_status where id = cid);

  -- edit_credit_use edits and clears it with the usual conflict check
  perform edit_record_now(
    'travel_credit_uses', uid, '{"avoidable_premium_cents":4000}',
    '{"avoidable_premium_cents":5000}'
  );
  assert(select avoidable_premium_cents = 4000 from travel_credit_uses where id = uid);
  begin
    perform edit_record_now(
      'travel_credit_uses', uid, '{"avoidable_premium_cents":1}', '{"avoidable_premium_cents":5000}'
    );
    raise exception 'conflict accepted';
  exception
    when raise_exception then
      if sqlerrm not like 'That record changed%' then
        raise;
      end if;
  end;
  perform edit_record_now(
    'travel_credit_uses', uid, '{"avoidable_premium_cents":null}',
    '{"avoidable_premium_cents":4000}'
  );
  assert(select avoidable_premium_cents is null from travel_credit_uses where id = uid);
  begin
    update travel_credit_uses set avoidable_premium_cents = -1 where id = uid;
    raise exception 'negative accepted';
  exception
    when check_violation then
      null;
  end;
end
$$;

-- MCP save_flight links charges to the flight and keeps them when a later edit omits transaction_ids
do $$
declare
  acct uuid;
  fl uuid;
  t1 uuid;
  base jsonb := '{"date":"2026-01-01","route":"AAA-BBB","status":"flown","airlines":"","refs":"","program":"","points":null,"cash":0,"refunded":0,"credits_used":"","passengers":"","memo":""}';
begin
  insert into accounts (name, kind) values ('Flight charges', 'credit') returning id into acct;
  insert into transactions (account_id, date, amount_cents, memo, source)
    values (acct, '2026-01-01', -5000, 'Fare', 'manual')
    returning id into t1;
  insert into flights (date, route) values ('2026-01-01', 'AAA-BBB') returning id into fl;
  perform log_and_apply(
    'apply_record_change', 'save_flight',
    base || jsonb_build_object('id', fl, 'transaction_ids', jsonb_build_array(t1)), 'Link',
    (select to_jsonb(f) from flights f where id = fl)
  );
  assert(select transaction_ids = array[t1] from flights where id = fl), 'charge not linked';
  perform log_and_apply(
    'apply_record_change', 'save_flight', base || jsonb_build_object('id', fl, 'memo', 'x'),
    'Keep', (select to_jsonb(f) from flights f where id = fl)
  );
  assert(select transaction_ids = array[t1] and memo = 'x' from flights where id = fl),
    'omitted links were dropped';
  perform log_and_apply(
    'apply_record_change', 'save_flight',
    base || jsonb_build_object('id', fl, 'status', 'cancelled', 'refs', 'ABC123', 'cash', 50),
    'Cancel', (select to_jsonb(f) from flights f where id = fl)
  );
  assert(
    select transaction_ids = array[t1] and status = 'cancelled' and not verified
    from flights
    where id = fl
  ),
    'cancelling or correcting a flight dropped its charges';
  perform log_and_apply(
    'apply_record_change',
    'save_flight',
    base || jsonb_build_object(
      'airlines', 'Alaska', 'cash', 50, 'transaction_ids', jsonb_build_array(t1)
    ),
    'New',
    null
  );
  assert(select transaction_ids = array[t1] from flights where airlines = 'Alaska'),
    'a new flight saved with its charges lost them';
  perform log_and_apply(
    'apply_record_change', 'save_flight',
    base || jsonb_build_object('id', fl, 'transaction_ids', '[]'::jsonb), 'Unlink',
    (select to_jsonb(f) from flights f where id = fl)
  );
  assert(select transaction_ids = '{}' from flights where id = fl), 'charge not unlinked';
end
$$;
rollback;

\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  cid uuid;
  prior jsonb;
begin
  insert into travel_credits (issuer, kind, amount_cents)
    values ('Expiry fixture', 'other', 1000)
    returning id into cid;
  select to_jsonb(c) into prior from travel_credits c where id = cid;
  perform log_and_apply(
    'apply_wallet_change', 'save_travel_credit',
    jsonb_build_object('id', cid, 'expiry_status', 'expired'), 'Mark expired', prior
  );
  assert(
    select expiry_status = 'expired'
      and expires_on is null
      and remaining_cents = 1000
      and usable_cents = 0
    from travel_credit_status
    where id = cid
  ),
    'expired status or nominal balance lost';
  select to_jsonb(c) into prior from travel_credits c where id = cid;
  perform log_and_apply(
    'apply_wallet_change', 'save_travel_credit',
    jsonb_build_object('id', cid, 'expiry_status', 'no_expiration'), 'Mark no expiration', prior
  );
  assert(
    select expiry_status = 'no_expiration' and expires_on is null and usable_cents = 1000
    from travel_credit_status
    where id = cid
  ),
    'no-expiration status lost';
  begin
    update travel_credits set expires_on = '2027-01-01' where id = cid;
    raise exception 'contradictory date accepted';
  exception
    when check_violation then
      null;
  end;
  select to_jsonb(c) into prior from travel_credits c where id = cid;
  perform log_and_apply(
    'apply_wallet_change', 'save_travel_credit', jsonb_build_object('id', cid, 'memo', 'Updated'),
    'Update memo', prior
  );
  assert(select expiry_status = 'no_expiration' from travel_credits where id = cid),
    'unrelated edit reset expiry';
end
$$;
rollback;

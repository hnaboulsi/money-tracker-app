\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  a uuid;
  t uuid;
  d uuid;
  r uuid;
  pend uuid;
  who uuid;
  n int;
begin
  insert into accounts (name, kind) values ('Archive fixture', 'credit') returning id into a;
  insert into transactions (account_id, date, amount_cents, memo)
    values (a, current_date, -5000, 'Sneakers')
    returning id into t;
  delete from transactions where id = t;
  begin
    delete from archive where table_name = 'transactions';
    raise exception 'archive delete allowed';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    update archive set row = '{}' where table_name = 'transactions';
    raise exception 'archive update allowed';
  exception
    when insufficient_privilege then
      null;
  end;
  perform restore_archived(
    (select id from archive where table_name = 'transactions' and row ->> 'id' = t::text)
  );
  insert into change_log (tool, args, summary, status, applied_at)
    values ('edit_transactions', '{}', 'fixture', 'applied', now())
    returning id into d;
  begin
    delete from change_log where id = d;
    raise exception 'change log delete allowed';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    update change_log set summary = 'rewritten' where id = d;
    raise exception 'applied change edited';
  exception
    when raise_exception then
      null;
  end;
  insert into transactions (
    account_id, date, amount_cents, memo, description, source, source_id, pending
  )
    values (a, current_date - 1, -12000, 'Bistro', 'Bistro', 'simplefin', 'auth-dinner', true)
    returning id into pend;
  insert into people (name) values ('Archive friend') returning id into who;
  insert into ious (person_id, transaction_id, amount_cents, date)
    values (who, pend, 6000, current_date - 1);
  insert into sync_match_reviews (
    account_id, source_id, date, amount_cents, description, candidate_ids
  )
    values (a, 'posted-dinner', current_date, -14400, 'Bistro', array[pend])
    returning id into r;
  perform resolve_sync_match(r, pend);
  assert(
    select source_id = 'posted-dinner' and amount_cents = -14400 and not pending
    from transactions
    where id = pend
  ),
    'pending row takes the posted identity';
  assert exists(select 1 from ious where transaction_id = pend), 'IOU stays on the purchase';
  select count(*) into n from ledger_balances(array[a], 2);
  assert n = 4;
  assert(
    select ledger_cents from ledger_balances(array[a], 0) where through = current_date
  ) = -19400;
end
$$;
rollback;

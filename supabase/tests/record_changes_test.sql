\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('14000000-0000-4000-8000-000000000001', 'Test investment', 'investment');
do $$
declare
  original_count integer;
  change_id uuid;
  result uuid;
begin
  select count(*) into original_count from transactions;
  begin
    perform add_transaction_atomic(
      '{"account_id":"14000000-0000-4000-8000-000000000001","date":"2026-09-14","memo":"Atomic failure","amount_cents":-600,"ious":[{"person_id":"99999999-9999-4999-8999-999999999999","amount_cents":300}]}'
    );
    raise exception 'Expected allocation failure';
  exception
    when foreign_key_violation then
      null;
  end;
  assert(select count(*) from transactions) = original_count,
    'failed allocation kept the transaction';
  insert into change_log (tool, args, summary)
    values (
      'add_transaction',
      '{"account_id":"14000000-0000-4000-8000-000000000001","date":"2026-09-14","memo":"Atomic change","amount":-30,"ious":[{"person":"Priya","amount":15}]}',
      'Atomic'
    )
    returning id into change_id;
  result = apply_record_change(change_id);
  assert apply_record_change(change_id) = result, 'retry returned a different record';
  assert(select count(*) from transactions where memo = 'Atomic change') = 1,
    'retry duplicated transaction';
  assert(select count(*) from ious where transaction_id = result) = 1, 'IOU not saved';
  insert into change_log (tool, args, summary)
    values (
      'save_flight',
      '{"date":"2026-09-14","status":"flown","route":"DEN-AUS","airlines":"","refs":"XYZ","program":"","cash":120,"refunded":0,"credits_used":"","passengers":"Me","memo":"Seat: keep","needs_review":true}',
      'Flight'
    )
    returning id into change_id;
  result = apply_record_change(change_id);
  update flights set verified = true where id = result;
  update flights set needs_review = false where id = result;
  assert(select verified and not needs_review from flights where id = result),
    'review-only edit changed verification';
  update flights set needs_review = true where id = result;
  update flights set cash_cents = 15000 where id = result;
  assert(
    select not verified and needs_review and memo = 'Seat: keep' from flights where id = result
  ),
    'verification stale or notes lost';
  insert into change_log (tool, args, summary, before)
    select
      'save_flight',
      jsonb_build_object('id', id, 'date', date, 'route', route),
      'Stale',
      to_jsonb(f)
    from flights f
    where id = result
    returning id
    into change_id;
  update flights set memo = 'Changed after preview' where id = result;
  begin
    perform apply_record_change(change_id);
    raise exception 'Expected stale rejection';
  exception
    when raise_exception then
      assert sqlerrm like 'Record changed%', 'wrong stale error';
  end;
  assert(select status = 'pending' from change_log where id = change_id),
    'failed change marked applied';
  insert into investment_snapshots (account_id, date, value_cents, fetched_at)
    values (
      '14000000-0000-4000-8000-000000000001', '2026-09-14', 5000, now()
    ) on conflict(account_id, date) do update
    set value_cents = excluded.value_cents;
  insert into investment_snapshots (account_id, date, value_cents, fetched_at)
    values (
      '14000000-0000-4000-8000-000000000001', '2026-09-14', 0, now()
    ) on conflict(account_id, date) do update
    set value_cents = excluded.value_cents;
  assert(
    select count(*) = 1 and min(value_cents) = 0
    from investment_snapshots
    where account_id = '14000000-0000-4000-8000-000000000001'
  ),
    'snapshot did not update';
end
$$;
set request.jwt.claim.sub = '00000000-0000-4000-8000-000000000099';
do $$
begin
  assert(select count(*) from investment_snapshots) = 0, 'another user can read history';
end
$$;
rollback;
\echo 'record change tests passed'

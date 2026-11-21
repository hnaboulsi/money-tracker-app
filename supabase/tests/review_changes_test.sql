\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  acct uuid;
  buy uuid;
  pid uuid;
  review uuid;
  cand uuid;
  log uuid;
  err text;
  snapshot jsonb;
begin
  insert into accounts (name, kind) values ('Review account', 'checking') returning id into acct;
  insert into transactions (account_id, date, amount_cents, memo, category, source)
    values (acct, '2026-10-01', -10000, 'Review dinner', 'Food', 'manual')
    returning id into buy;
  insert into people (name) values ('Review cash') returning id into pid;
  insert into ious (person_id, transaction_id, amount_cents, date)
    values (pid, buy, 5000, '2026-10-01');

  -- Cash through the same logged MCP writer is a repayment, with purchase-month spending evidence.
  log := log_and_apply(
    'apply_review_change',
    'settle_person',
    jsonb_build_object(
      'person_id', pid, 'date', '2026-10-02', 'cash', true, 'expected_balance', 5000
    ),
    'Cash repayment',
    null
  );
  assert(select status = 'applied' from change_log where id = log);
  assert(select balance_cents = 0 and settled_at is not null from person_balances where id = pid);
  assert(
    select repaid_cents = 5000 and status = 'paid'
    from iou_status
    where person_id = pid and purchase_id = buy
  );
  assert(select sum(spent_cents) = 5000 from spending_entries where id = buy or refund_of = buy);
  assert not exists(select 1 from ious where person_id = pid and memo = 'Settled up');
  begin
    perform settle_person(pid, '2026-10-03', expected_balance => 5000, cash => true);
    err := null;
  exception
    when others then
      err := sqlerrm;
  end;
  assert err like '%Balance changed%';

  -- Settling with no payment is forgiveness, never cash received.
  insert into people (name) values ('Review forgive') returning id into pid;
  insert into ious (person_id, transaction_id, amount_cents, date)
    values (pid, buy, 1000, '2026-10-01');
  perform settle_person(pid, '2026-10-02', null, 1000);
  assert(
    select repaid_cents = 0 and status = 'paid'
    from iou_status
    where person_id = pid and purchase_id = buy
  );

  -- Matching, keeping separate and pending dismissal are logged atomically and check the captured review.
  insert into transactions (account_id, date, amount_cents, memo, source, source_id)
    values (acct, '2026-10-03', -2000, 'Statement purchase', 'csv', 'review-csv')
    returning id into cand;
  insert into sync_match_reviews (
    account_id, source_id, date, amount_cents, description, pending, candidate_ids
  )
    values (acct, 'review-bank', '2026-10-03', -2000, 'Bank purchase', false, array[cand])
    returning id into review;
  select to_jsonb(r) into snapshot from sync_match_reviews r where id = review;
  log := log_and_apply(
    'apply_review_change', 'resolve_sync_match',
    jsonb_build_object('review_id', review, 'candidate_id', cand), 'Match', snapshot
  );
  assert(
    select status = 'matched' and transaction_id = cand from sync_match_reviews where id = review
  );
  assert(
    select source = 'simplefin' and source_id = 'review-bank' from transactions where id = cand
  );
  assert(select status = 'applied' from change_log where id = log);
  begin
    perform log_and_apply(
      'apply_review_change', 'resolve_sync_match',
      jsonb_build_object('review_id', review, 'candidate_id', null), 'stale match', snapshot
    );
    err := null;
  exception
    when others then
      err := sqlerrm;
  end;
  assert err like '%changed since it was read%';
  assert not exists(select 1 from change_log where summary = 'stale match');
  insert into sync_match_reviews (
    account_id, source_id, date, amount_cents, description, pending, candidate_ids
  )
    values (acct, 'review-separate', '2026-10-03', -2500, 'Another purchase', false, array[cand])
    returning id into review;
  select to_jsonb(r) into snapshot from sync_match_reviews r where id = review;
  perform log_and_apply(
    'apply_review_change', 'resolve_sync_match',
    jsonb_build_object('review_id', review, 'candidate_id', null), 'Keep separate', snapshot
  );
  assert(
    select status = 'separate' and transaction_id is not null
    from sync_match_reviews
    where id = review
  );
  insert into sync_match_reviews (
    account_id, source_id, date, amount_cents, description, pending, candidate_ids
  )
    values (acct, 'review-pending', '2026-10-03', -2500, 'Authorization', true, array[cand])
    returning id into review;
  select to_jsonb(r) into snapshot from sync_match_reviews r where id = review;
  perform log_and_apply(
    'apply_review_change', 'dismiss_pending_sync_match', jsonb_build_object('review_id', review),
    'Dismiss', snapshot
  );
  assert(select status = 'dismissed' from sync_match_reviews where id = review);
  assert not has_function_privilege(
    'anon', 'settle_person(uuid,date,uuid,bigint,uuid[],bigint,text,boolean)', 'EXECUTE'
  );
  assert not has_function_privilege(
    'mcp_reader', 'settle_person(uuid,date,uuid,bigint,uuid[],bigint,text,boolean)', 'EXECUTE'
  );
end
$$;
rollback;
\echo 'review change tests passed'

\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  card uuid;
  acct uuid;
  payment uuid;
  original uuid;
  review_id uuid;
  separate_review uuid;
  separate_id uuid;
  pending_review uuid;
  token uuid := gen_random_uuid();
  i integer;
begin
  insert into accounts (name, kind) values ('Reliability card', 'credit') returning id into card;
  insert into accounts (name, kind) values ('Reliability bank', 'checking') returning id into acct;
  insert into transactions (account_id, date, amount_cents, memo)
    values (card, '2026-10-03', 1200, 'Payment Thank You')
    returning id into payment;
  assert(select spending_type = 'transfer' from transactions where id = payment);
  update transactions set spending_type = 'income' where id = payment;
  update transactions set memo = 'Payment Thank You Updated' where id = payment;
  assert(select spending_type = 'income' from transactions where id = payment),
    'owner classification was overwritten';
  insert into transactions (account_id, date, amount_cents, memo, source, source_id, category, note)
    values (
      acct, '2026-10-03', -2300, 'Statement purchase', 'csv', 'ref:one', 'Travel', 'Keep note'
    )
    returning id into original;
  insert into sync_match_reviews (
    account_id, source_id, date, amount_cents, description, candidate_ids
  )
    values (acct, 'bank-one', '2026-10-04', -2300, 'Bank purchase', array[original])
    returning id into review_id;
  perform resolve_sync_match(review_id, original);
  assert(
    select source = 'simplefin'
      and source_id = 'bank-one'
      and category = 'Travel'
      and note = 'Keep note'
    from transactions
    where id = original
  );
  assert(
    select r.status = 'matched' and r.original ->> 'source_id' = 'ref:one'
    from sync_match_reviews r
    where r.id = review_id
  );
  insert into sync_match_reviews (
    account_id, source_id, date, amount_cents, description, candidate_ids
  )
    values (acct, 'bank-two', '2026-10-05', -2300, 'Another purchase', array[original])
    returning id into separate_review;
  separate_id := resolve_sync_match(separate_review, null);
  assert(
    select source = 'simplefin' and source_id = 'bank-two' from transactions where id = separate_id
  );
  assert(select status = 'separate' from sync_match_reviews where id = separate_review);
  insert into sync_match_reviews (
    account_id, source_id, date, amount_cents, description, pending, candidate_ids
  )
    values (acct, 'bank-pending', '2026-10-05', -2300, 'Pending purchase', true, array[original])
    returning id into pending_review;
  perform dismiss_pending_sync_match(pending_review);
  assert(select status = 'dismissed' from sync_match_reviews where id = pending_review);
  begin
    perform dismiss_pending_sync_match(separate_review);
    raise exception 'resolved review dismissed';
  exception
    when raise_exception then
      assert sqlerrm like 'This pending review%';
  end;
  assert(select outcome from begin_sync_attempt(token, 'automatic', null)) = 'running';
  for i in 1..20 loop
    assert reserve_simplefin_request(token, false);
  end loop;
  assert not reserve_simplefin_request(token, true), 'backfill spent the recent-sync reserve';
  for i in 1..4 loop
    assert reserve_simplefin_request(token, false);
  end loop;
  assert not reserve_simplefin_request(token, false), 'daily limit exceeded';
  perform release_sync_lease(token);
  begin
    perform reserve_simplefin_request(token, false);
    raise exception 'released lease accepted';
  exception
    when raise_exception then
      assert sqlerrm like 'Sync lease expired%';
  end;
end
$$;
do $$
declare
  acct uuid;
  gap uuid;
  statement_id uuid := gen_random_uuid();
begin
  insert into accounts (name, kind)
    values ('Empty history fixture', 'checking')
    returning id into acct;
  insert into sync_coverage_gaps (account_id, gap_from, gap_through, backfill_before, reason)
    values (acct, '2026-07-01', '2026-10-15', '2026-09-15', 'Fixture history')
    returning id into gap;
  perform mark_empty_sync_window(gap, statement_id, '2026-08-10', '2026-09-15', now());
  assert(
    select not needs_statement
      and gap_from = '2026-07-01'
      and gap_through = '2026-08-09'
      and backfill_before = '2026-08-09'
    from sync_coverage_gaps
    where id = gap
  );
  assert(
    select needs_statement
      and gap_from = '2026-08-10'
      and gap_through = '2026-09-15'
      and resolved_at is null
    from sync_coverage_gaps
    where id = statement_id
  );

  -- An empty window at the gap's own start replaces the reason recorded for the gap.
  perform mark_empty_sync_window(gap, gen_random_uuid(), '2026-07-01', '2026-08-09', now());
  assert(
    select needs_statement and reason = 'No posted transactions returned'
    from sync_coverage_gaps
    where id = gap
  ),
    'empty window kept a stale reason';
end
$$;
reset role;
set role mcp_reader;
do $$
begin
  assert not has_table_privilege(current_user, 'sync_request_log', 'SELECT');
  assert not has_function_privilege(
    current_user, 'reserve_simplefin_request(uuid,boolean)', 'EXECUTE'
  );
  assert not has_function_privilege(current_user, 'resolve_sync_match(uuid,uuid)', 'EXECUTE');
  assert not has_function_privilege(current_user, 'dismiss_pending_sync_match(uuid)', 'EXECUTE');
end
$$;
rollback;
\echo 'sync reliability tests passed'

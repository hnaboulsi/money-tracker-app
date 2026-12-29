-- Applied to the snapshot after the schema. PostgREST passes the token's claims in one setting.
create or replace function auth.uid() returns uuid
language sql stable
as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;

create function demo_today() returns date
language sql stable
as $$
  select (now() at time zone 'America/Los_Angeles')::date
$$;

insert into app_owner values ('00000000-0000-4000-8000-000000000001');

-- The demo only reads.
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
revoke execute on all functions in schema public from public, authenticated;
grant execute on function
  is_me(), demo_today(), clean_merchant(text), non_spending_category(text), split_category_allowed(text),
  split_snapshot(uuid), reimbursement_link_set(uuid), read_sync_activity(),
  transactions_in_category(text, boolean)
to authenticated;

-- The seed runs 45 days past the build date. Show each day's rows once that day arrives, so the
-- demo keeps moving between rebuilds. A card payment shows as scheduled until its day.
create policy arrived on transactions as restrictive for select to authenticated
  using (
    date <= (select demo_today())
    and (not pending or date > (select demo_today()) - 5)
  );
create policy arrived on investment_snapshots as restrictive for select to authenticated
  using (date <= (select demo_today()));
create policy arrived on card_statements as restrictive for select to authenticated
  using (closes_on <= (select demo_today()));
create policy arrived on card_payments as restrictive for select to authenticated
  using ((card_transaction_id is null) = (scheduled_on > (select demo_today())));
create policy arrived on sync_runs as restrictive for select to authenticated
  using (created_at <= now());
create policy arrived on sync_attempts as restrictive for select to authenticated
  using (started_at <= now());

-- Called when a server instance starts: moves balances and the last sync up to the newest
-- snapshot that has arrived.
create function demo_catch_up() returns void
language sql
as $$
  update holdings h
  set market_value_cents = round(h.market_value_cents::numeric * s.value_cents / a.balance_cents)
  from accounts a
  join lateral (
    select value_cents
    from investment_snapshots
    where account_id = a.id and fetched_at <= now()
    order by date desc
    limit 1
  ) s on true
  where h.account_id = a.id;

  update accounts a
  set balance_cents = s.value_cents, balance_at = s.fetched_at
  from (
    select distinct on (account_id) account_id, value_cents, fetched_at
    from investment_snapshots
    where fetched_at <= now()
    order by account_id, date desc
  ) s
  where s.account_id = a.id;

  update sync_coverage c
  set
    checked_at = a.balance_at,
    requested_through = a.balance_at::date,
    coverage_through = a.balance_at::date,
    recent_through = a.balance_at::date,
    recent_success_at = a.balance_at,
    recent_sweep_at = a.balance_at
  from accounts a
  where a.id = c.account_id;
$$;

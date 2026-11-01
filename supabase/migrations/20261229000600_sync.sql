-- Bank sync through SimpleFIN: one run at a time, date coverage, and matches that need a decision.

create table sync_lease (
  id boolean primary key default true check (id),
  token uuid,
  expires_at timestamptz,
  provider_retry_at timestamptz
);

insert into sync_lease default values;

create table sync_attempts (
  id uuid primary key,
  trigger text not null check (trigger in ('manual', 'automatic', 'mcp')),
  account_id uuid,
  started_at timestamptz not null,
  expires_at timestamptz,
  finished_at timestamptz,
  outcome text not null
    check (outcome in (
      'running', 'completed', 'partial', 'failed', 'timed_out', 'interrupted', 'busy',
      'cooldown'
    ))
);
create index sync_attempts_started on sync_attempts (started_at desc, id);

create table sync_request_log (
  requested_at timestamptz not null default clock_timestamp()
);
create index sync_request_log_requested_at on sync_request_log (requested_at);

create table sync_runs (
  id uuid primary key default gen_random_uuid(),
  ok boolean not null,
  inserted integer not null default 0,
  merged integer not null default 0,
  error text,
  feed_accounts jsonb,
  created_at timestamptz not null default now(),
  full_feed_ids text[],
  recent_ok boolean,
  balance_drift jsonb
);

create table sync_coverage (
  account_id uuid primary key references accounts on delete cascade,
  requested_from date not null,
  requested_through date not null,
  coverage_from date,
  coverage_through date,
  oldest_returned date,
  checked_at timestamptz not null default now(),
  request_error text,
  backfill_from date,
  backfill_through date,
  backfill_checked_at timestamptz,
  backfill_error text,
  recent_from date,
  recent_through date,
  recent_success_at timestamptz,
  recent_sweep_at timestamptz
);

create table sync_coverage_gaps (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts on delete cascade,
  gap_from date not null,
  gap_through date not null,
  reason text not null,
  backfill_before date not null,
  created_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  resolved_at timestamptz,
  needs_statement boolean not null default false,
  check (gap_from <= gap_through),
  check (backfill_before between gap_from and gap_through)
);
create index sync_coverage_gaps_unresolved on sync_coverage_gaps (account_id, gap_from)
  where resolved_at is null;

create table sync_match_reviews (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts,
  source_id text not null,
  date date not null,
  amount_cents bigint not null,
  description text not null default '',
  pending boolean not null default false,
  candidate_ids uuid[] not null,
  status text not null default 'open'
    check (status in ('open', 'matched', 'separate', 'dismissed')),
  transaction_id uuid references transactions on delete set null,
  original jsonb,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (account_id, source_id)
);
create index sync_match_reviews_open on sync_match_reviews (created_at) where status = 'open';

create function begin_sync_attempt(
  p_token uuid,
  p_trigger text,
  p_account uuid
) returns table(outcome text, retry_at timestamptz)
language plpgsql set search_path = public
as $$
declare
  lease sync_lease;
  started timestamptz;
  retry timestamptz;
  state text;
begin
  select * into strict lease from sync_lease where id for update;
  started := clock_timestamp();
  update sync_attempts a
    set outcome = 'interrupted', finished_at = a.expires_at
    where a.outcome = 'running' and a.expires_at <= started;
  if lease.expires_at > started then
    state := 'busy';
    retry := lease.expires_at;
  elsif p_trigger <> 'automatic' then
    select max(created_at) + interval '1 minute'
    into retry
    from sync_runs
    where created_at > started - interval '1 minute';
    if retry is not null then
      state := 'cooldown';
    end if;
  end if;
  if state is not null then
    insert into sync_attempts (id, trigger, account_id, started_at, finished_at, outcome)
      values (p_token, p_trigger, p_account, started, started, state);
    return query select state, retry;
    return;
  end if;
  retry := started + interval '5 minutes';
  update sync_lease set token = p_token, expires_at = retry where id;
  insert into sync_attempts (id, trigger, account_id, started_at, expires_at, outcome)
    values (p_token, p_trigger, p_account, started, retry, 'running');
  return query select 'running'::text, retry;
end
$$;

create function assert_sync_lease(p_token uuid) returns void
language plpgsql set search_path = public
as $$
begin
  if not exists(
    select 1 from sync_lease where id = true and token = p_token and expires_at > clock_timestamp()
  ) then
    raise exception 'Sync lease expired; try again';
  end if;
end
$$;

create function release_sync_lease(p_token uuid) returns void
language plpgsql set search_path = public
as $$
begin
  update sync_lease set token = null, expires_at = null where id = true and token = p_token;
end
$$;

create function finish_sync_attempt(p_token uuid, p_outcome text) returns void
language plpgsql set search_path = public
as $$
begin
  -- Same lock order as acquisition. An expired worker cannot release the next run.
  perform release_sync_lease(p_token);
  update sync_attempts a
    set outcome = p_outcome, finished_at = clock_timestamp()
    where a.id = p_token and a.outcome = 'running';
end
$$;

create function reserve_simplefin_request(p_token uuid, p_backfill boolean) returns boolean
language plpgsql set search_path = public
as $$
declare
  lease sync_lease;
  n integer;
begin
  select * into strict lease from sync_lease where id for update;
  if lease.token is distinct from p_token
    or lease.expires_at is null
    or lease.expires_at <= clock_timestamp() then
    raise exception 'Sync lease expired; try again';
  end if;
  if lease.provider_retry_at > clock_timestamp() then
    if p_backfill then
      return false;
    end if;
    raise exception 'SimpleFIN is limiting requests. Try again after % UTC.',
      to_char(lease.provider_retry_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI');
  end if;
  delete from sync_request_log where requested_at <= clock_timestamp() - interval '24 hours';
  select count(*) into n from sync_request_log;
  if n >= (case when p_backfill then 20 else 24 end) then
    return false;
  end if;
  insert into sync_request_log default values;
  return true;
end
$$;

create function defer_simplefin_requests(p_token uuid, p_retry_at timestamptz) returns void
language plpgsql set search_path = public
as $$
begin
  update sync_lease
    set provider_retry_at = greatest(provider_retry_at, p_retry_at)
    where id and token = p_token and expires_at > clock_timestamp();
end
$$;

create function read_sync_activity() returns jsonb
language sql stable set search_path = public
as $$
  select jsonb_build_object(
    'active',
      (
        select to_jsonb(a)
        from sync_attempts a
        where a.outcome = 'running' and a.expires_at > now()
        order by a.started_at desc, a.id
        limit 1
      ),
    'latest',
      (
        select case
          when a.outcome = 'running'
            and a.expires_at <= now() then to_jsonb(a) || jsonb_build_object(
              'outcome', 'interrupted', 'finished_at', a.expires_at
            )
          else to_jsonb(a)
        end
        from sync_attempts a
        order by a.started_at desc, a.id
        limit 1
      ),
    'lastFinishedAt',
      (
        select max(coalesce(a.finished_at, a.expires_at))
        from sync_attempts a
        where a.outcome not in ('busy', 'cooldown')
          and (a.finished_at is not null or a.expires_at <= now())
      )
  );
$$;

create function mark_empty_sync_window(
  p_gap uuid,
  p_statement uuid,
  p_from date,
  p_through date,
  p_attempted timestamptz
) returns void
language plpgsql set search_path = public
as $$
declare
  g sync_coverage_gaps;
begin
  select *
  into strict g
  from sync_coverage_gaps
  where id = p_gap and resolved_at is null and not needs_statement
  for update;
  if p_from < g.gap_from or p_through > g.backfill_before or p_from > p_through then
    raise exception 'The requested window no longer belongs to this sync gap';
  end if;
  if p_from = g.gap_from then
    update sync_coverage_gaps
      set
        needs_statement = true,
        gap_through = p_through,
        backfill_before = p_through,
        last_attempt_at = p_attempted,
        reason = 'No posted transactions returned'
      where id = g.id;
  else
    update sync_coverage_gaps
      set gap_through = p_from - 1, backfill_before = p_from - 1, last_attempt_at = p_attempted
      where id = g.id;
    insert into sync_coverage_gaps (
      id, account_id, gap_from, gap_through, backfill_before, reason, last_attempt_at,
      needs_statement
    )
      values (
        p_statement, g.account_id, p_from, p_through, p_through, 'No posted transactions returned',
        p_attempted, true
      );
  end if;
end
$$;

create function observe_simplefin_transactions(p_rows jsonb) returns void
language sql set search_path = public
as $$
  update transactions t
    set bank_observed = jsonb_build_object(
      'date', s.date, 'amount_cents', s.amount_cents, 'description', s.description
    )
    from jsonb_to_recordset(p_rows) as s(
      id uuid, source_id text, date date, amount_cents bigint, description text
    )
    where t.id = s.id
      and t.source = 'simplefin'
      and t.source_id = s.source_id
      and t.date = s.date
      and t.amount_cents = s.amount_cents
      and not t.pending
      and not t.stale
      and t.bank_observed is null;
$$;

create function ledger_balances(
  p_accounts uuid[],
  p_days integer default 7
) returns table(account_id uuid, through date, ledger_cents bigint, pending_cents bigint)
language sql stable set search_path = public
as $$
  with days as (
    select generate_series(
      (now() at time zone 'America/Los_Angeles')::date - greatest(p_days, 0),
      (now() at time zone 'America/Los_Angeles')::date + 1, interval '1 day'
    )::date d
  )
  select
    a,
    d,
    coalesce(
      (
        select sum(amount_cents)
        from transactions t
        where t.account_id = a and not t.stale and not t.pending and t.date <= d
      ),
      0
    )::bigint,
    coalesce(
      (
        select sum(amount_cents)
        from transactions t
        where t.account_id = a and not t.stale and t.pending
      ),
      0
    )::bigint
  from unnest(p_accounts) a
  cross join days
$$;

create function resolve_sync_match(p_review uuid, p_candidate uuid default null) returns uuid
language plpgsql set search_path = public
as $$
declare
  r sync_match_reviews;
  t transactions;
  result_id uuid;
begin
  select * into r from sync_match_reviews where id = p_review for update;
  if not found or r.status <> 'open' then
    raise exception 'This review is no longer open';
  end if;
  if p_candidate is not null then
    if r.pending then
      raise exception 'Wait for this bank transaction to post before matching it';
    end if;
    if not (p_candidate = any(r.candidate_ids)) then
      raise exception 'Choose one of the suggested transactions';
    end if;
    select * into t from transactions where id = p_candidate for update;
    if found
      and t.source = 'simplefin'
      and t.pending
      and t.account_id = r.account_id
      and sign(t.amount_cents) = sign(r.amount_cents)
      and abs(t.date - r.date) <= 5 then
      update transactions
        set
          source_id = r.source_id,
          date = r.date,
          amount_cents = r.amount_cents,
          pending = false,
          stale = false,
          description = r.description,
          matched_at = now(),
          bank_observed = jsonb_build_object(
            'date', r.date, 'amount_cents', r.amount_cents, 'description', r.description
          )
        where id = t.id;
    elsif not found
      or t.source <> 'csv'
      or t.account_id <> r.account_id
      or t.amount_cents <> r.amount_cents
      or abs(t.date - r.date) > 5 then
      raise exception 'The suggested transaction changed; sync again and review it';
    else
      update transactions
        set source = 'simplefin', source_id = r.source_id, matched_at = now()
        where id = t.id;
    end if;
    update sync_match_reviews
      set
        status = 'matched',
        transaction_id = t.id,
        resolved_at = now(),
        original = jsonb_build_object(
          'source', t.source, 'source_id', t.source_id, 'matched_at', t.matched_at,
          'pending', t.pending, 'date', t.date, 'amount_cents', t.amount_cents
        )
      where id = r.id;
    result_id := t.id;
  else
    insert into transactions (
      account_id, date, amount_cents, memo, description, source, source_id, pending
    )
      values (
        r.account_id, r.date, r.amount_cents,
        coalesce(nullif(r.description, ''), '(no description)'), r.description, 'simplefin',
        r.source_id, r.pending
      )
      returning id into result_id;
    if result_id is null then
      raise exception 'This bank transaction is archived; restore it instead';
    end if;
    update sync_match_reviews
      set status = 'separate', transaction_id = result_id, resolved_at = now()
      where id = r.id;
  end if;
  return result_id;
end
$$;

create function dismiss_pending_sync_match(p_review uuid) returns void
language plpgsql set search_path = public
as $$
begin
  update sync_match_reviews
    set status = 'dismissed', resolved_at = now()
    where id = p_review and status = 'open' and pending;
  if not found then
    raise exception 'This pending review is no longer open';
  end if;
end
$$;

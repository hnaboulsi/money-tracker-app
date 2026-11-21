-- Who may do what. The app signs in as one owner: row level security lets `authenticated` through
-- only when is_me() is true. `service_role` runs the scheduled sync. `mcp_reader` backs the MCP
-- query tool and can only read. Every grant is written out, so nothing depends on default privileges.

-- Set its password once: alter role mcp_reader password '<long random>';
do $$
begin
  if not exists(select 1 from pg_roles where rolname = 'mcp_reader') then
    create role mcp_reader login;
  end if;
end
$$;
alter role mcp_reader set default_transaction_read_only = on;
alter role mcp_reader set statement_timeout = '5s';

grant usage on schema public to authenticated, service_role, mcp_reader;
revoke all on all tables in schema public from public, anon, authenticated, mcp_reader;
revoke all on all functions in schema public from public, anon, authenticated, mcp_reader;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;

do $$
declare
  t text;
begin
  -- No policy on app_owner: only is_me(), which runs as its definer, reads it.
  alter table app_owner enable row level security;

  foreach t in array array[
    'app_settings', 'archive', 'accounts', 'deleted_sources', 'holdings', 'investment_snapshots',
    'transactions', 'transaction_allocations', 'subscriptions',
    'cards', 'card_credits', 'credit_uses', 'card_statements', 'card_payments', 'inquiries',
    'points_programs',
    'trips', 'flights', 'trip_items', 'travel_credits', 'travel_credit_uses',
    'people', 'ious', 'reimbursement_links', 'followups',
    'sync_lease', 'sync_attempts', 'sync_request_log', 'sync_runs', 'sync_coverage',
    'sync_coverage_gaps', 'sync_match_reviews',
    'change_log'
  ] loop
    execute format('alter table %I enable row level security', t);
    -- The subselect makes Postgres call is_me() once per query instead of once per row.
    execute format(
      'create policy owner_all on %I to authenticated
        using ((select is_me())) with check ((select is_me()))', t
    );
    execute format('grant select, insert, update, delete on %I to authenticated', t);

    if t not in ('deleted_sources', 'sync_lease', 'sync_attempts', 'sync_request_log') then
      execute format('create policy mcp_read on %I for select to mcp_reader using (true)', t);
      execute format('grant select on %I to mcp_reader', t);
    end if;
  end loop;
end
$$;

-- History the owner's session can add to but not rewrite. restore_archived() empties the archive.
revoke update, delete on archive from authenticated;
revoke delete on change_log from authenticated;
revoke delete on sync_attempts, sync_match_reviews from authenticated;
revoke insert, delete on sync_lease from authenticated;
revoke update on sync_request_log, deleted_sources from authenticated;

grant select on
  account_balances, holding_gains, category_counts, over_refunded_purchases,
  uncategorized_transactions, spending_entries, card_statement_status, travel_credit_status,
  person_balances, iou_status, followup_receipt_links, followup_status
to authenticated, mcp_reader;

grant all on all tables in schema public to service_role;
grant execute on all functions in schema public to authenticated, service_role;
grant execute on function
  clean_merchant(text), non_spending_category(text), split_category_allowed(text),
  split_snapshot(uuid), reimbursement_link_set(uuid), transactions_in_category(text, boolean)
to mcp_reader;

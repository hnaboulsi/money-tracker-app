-- The change log, and the write functions the app and the MCP tools share.

create table change_log (
  id uuid primary key default gen_random_uuid(),
  tool text not null,
  args jsonb not null,
  summary text not null,
  status text not null default 'pending' check (status in ('pending', 'applied')),
  before jsonb,
  result_id uuid,
  applied_at timestamptz,
  created_at timestamptz not null default now()
);

create function freeze_logged_change() returns trigger
language plpgsql set search_path = public
as $$
begin
  if old.status <> 'pending' then
    raise exception 'Logged changes cannot be edited';
  end if;
  return new;
end
$$;

create trigger freeze_logged_change
  before update on change_log
  for each row execute function freeze_logged_change();

create function log_and_apply(
  p_fn text,
  p_tool text,
  p_args jsonb,
  p_summary text,
  p_before jsonb
) returns uuid
language plpgsql set search_path = public
as $$
declare
  log_id uuid;
begin
  if p_fn not in (
    'apply_record_change', 'apply_review_change', 'apply_payment_change', 'apply_wallet_change',
    'apply_tracker_change', 'apply_repayment_change', 'apply_removal', 'apply_setting_change'
  ) then
    raise exception 'Unknown apply function %', p_fn;
  end if;
  insert into change_log (tool, args, summary, before)
    values (p_tool, p_args, p_summary, p_before)
    returning id into log_id;
  execute format('select %I($1)', p_fn) using log_id;
  return log_id;
end
$$;

create function apply_record_change(change_id uuid) returns uuid
language plpgsql set search_path = public
as $$
declare
  entry change_log;
  a jsonb;
  item jsonb;
  current_row jsonb;
  result uuid;
  allocations jsonb = '[]';
  day date;
begin
  select * into entry from change_log where id = change_id for update;
  if not found then
    raise exception 'Change not found';
  end if;
  if entry.status = 'applied' then
    return entry.result_id;
  end if;
  a = entry.args;
  result = nullif(a ->> 'id', '')::uuid;
  day = coalesce((a ->> 'date')::date, (now() at time zone 'America/Los_Angeles')::date);
  if entry.before is not null then
    case entry.tool
      when 'delete_row' then
        if a ->> 'table' not in (
          'transactions', 'ious', 'people', 'holdings', 'credit_uses', 'card_credits', 'cards',
          'inquiries', 'points_programs', 'followups', 'card_statements', 'card_payments',
          'flights', 'subscriptions'
        ) then
          raise exception 'Unsupported table';
        end if;
        execute format(
          'select to_jsonb(t) from %I t where id=$1 for update', a ->> 'table'
        ) into current_row using result;
      when 'update_points' then
        select to_jsonb(p) into current_row from points_programs p where id = result for update;
      when 'save_flight' then
        select to_jsonb(f) into current_row from flights f where id = result for update;
      when 'save_subscription' then
        select to_jsonb(t) into current_row from subscriptions t where id = result for update;
      when 'save_account' then
        select to_jsonb(t) into current_row from accounts t where id = result for update;
      when 'save_holding' then
        select to_jsonb(t) into current_row from holdings t where id = result for update;
      else
        current_row = null;
    end case;
    if entry.tool in (
      'delete_row', 'update_points', 'save_flight', 'save_account', 'save_holding',
      'save_subscription'
    )
      and (current_row is null or not current_row @> entry.before) then
      raise exception 'Record changed since it was read; read it again';
    end if;
  end if;
  case entry.tool
    when 'add_transaction' then
      for item in select * from jsonb_array_elements(coalesce(a -> 'ious', '[]')) loop
        allocations = allocations || jsonb_build_array(
          jsonb_build_object(
            'person_id', ensure_named_record('people', item ->> 'person'),
            'amount_cents', round((item ->> 'amount')::numeric * 100)::bigint
          )
        );
      end loop;
      result = add_transaction_atomic(
        jsonb_build_object(
          'account_id', a ->> 'account_id', 'date', day,
          'amount_cents', round((a ->> 'amount')::numeric * 100)::bigint, 'memo', a ->> 'memo',
          'category', a ->> 'category', 'note', a ->> 'note', 'ious', allocations
        )
      );
    when 'add_iou' then
      insert into ious (person_id, amount_cents, date, memo, transaction_id)
        values (
          ensure_named_record('people', a ->> 'person'), round((a ->> 'amount')::numeric * 100),
          day, coalesce(a ->> 'memo', ''), (a ->> 'transaction_id')::uuid
        )
        returning id into result;
    when 'delete_row' then
      if a ->> 'table' not in (
        'transactions', 'ious', 'people', 'holdings', 'credit_uses', 'card_credits', 'cards',
        'inquiries', 'points_programs', 'followups', 'card_statements', 'card_payments', 'flights',
        'subscriptions'
      ) then
        raise exception 'Unsupported table';
      end if;
      execute format('delete from %I where id=$1', a ->> 'table') using result;
    when 'restore_archived' then
      perform restore_archived((a ->> 'archive_id')::uuid);
    when 'update_points' then
      if result is null then
        result = ensure_named_record('points_programs', a ->> 'program');
      end if;
      update points_programs
        set
          name = coalesce(a ->> 'rename', name),
          balance = coalesce((a ->> 'balance')::bigint, balance),
          balance_updated_at = case when a ? 'balance' then now() else balance_updated_at end,
          expires_on = case
            when a ? 'expires_on' then (a ->> 'expires_on')::date
            else expires_on
          end
        where id = result;
    when 'save_subscription' then
      if result is null then
        insert into subscriptions (name, amount_cents, interval, match, cancelled_on)
          values (
            a ->> 'name', (a ->> 'amount_cents')::bigint, a ->> 'interval',
            coalesce(a ->> 'match', ''), (a ->> 'cancelled_on')::date
          )
          returning id into result;
      else
        update subscriptions
          set
            name = a ->> 'name',
            amount_cents = (a ->> 'amount_cents')::bigint,
            interval = a ->> 'interval',
            match = coalesce(a ->> 'match', match),
            cancelled_on = case
              when a ? 'cancelled_on' then (a ->> 'cancelled_on')::date
              else cancelled_on
            end
          where id = result;
      end if;
    when 'save_account' then
      if result is null then
        insert into accounts (name, kind, last4, hidden)
          values (
            a ->> 'name', a ->> 'kind', a ->> 'last4', coalesce((a ->> 'hidden')::boolean, false)
          )
          returning id into result;
      else
        update accounts
          set
            name = coalesce(a ->> 'name', name),
            kind = coalesce(a ->> 'kind', kind),
            last4 = case when a ? 'last4' then a ->> 'last4' else last4 end,
            hidden = coalesce((a ->> 'hidden')::boolean, hidden)
          where id = result;
      end if;
      if entry.tool = 'save_account' and a ? 'externally_paid' then
        update accounts set externally_paid = (a ->> 'externally_paid')::boolean where id = result;
      end if;
    when 'save_holding' then
      if result is null then
        insert into holdings (account_id, symbol)
          values ((a ->> 'account_id')::uuid, upper(btrim(a ->> 'symbol')))
          returning id into result;
      end if;
      update holdings
        set
          symbol = upper(btrim(a ->> 'symbol')),
          description = coalesce(a ->> 'description', description),
          shares = coalesce((a ->> 'shares')::numeric, shares),
          cost_basis_cents = coalesce(
            round((a ->> 'cost_basis')::numeric * 100)::bigint, cost_basis_cents
          ),
          market_value_cents = coalesce(
            round((a ->> 'market_value')::numeric * 100)::bigint, market_value_cents
          ),
          updated_at = now()
        where id = result;
    when 'save_flight' then
      if result is null then
        insert into flights (date, route) values (day, a ->> 'route') returning id into result;
      end if;
      update flights
        set
          date = day,
          status = a ->> 'status',
          route = a ->> 'route',
          airlines = a ->> 'airlines',
          refs = a ->> 'refs',
          program = a ->> 'program',
          points = (a ->> 'points')::integer,
          cash_cents = round((a ->> 'cash')::numeric * 100),
          refunded_cents = round((a ->> 'refunded')::numeric * 100),
          credits_used = a ->> 'credits_used',
          passengers = a ->> 'passengers',
          memo = a ->> 'memo',
          needs_review = coalesce((a ->> 'needs_review')::boolean, needs_review),
          kind = case when a ? 'kind' then a ->> 'kind' else kind end,
          fare_cents = case
            when a ? 'fare' then round((a ->> 'fare')::numeric * 100)::bigint
            else fare_cents
          end,
          extras_cents = case
            when a ? 'extras' then round(coalesce((a ->> 'extras')::numeric, 0) * 100)::bigint
            else extras_cents
          end,
          my_cost_cents = case
            when a ? 'my_cost' then round((a ->> 'my_cost')::numeric * 100)::bigint
            else my_cost_cents
          end,
          rebooked_from = case
            when a ? 'rebooked_from' then (a ->> 'rebooked_from')::uuid
            else rebooked_from
          end,
          cabin = case when a ? 'cabin' then nullif(a ->> 'cabin', '') else cabin end,
          trip_id = case when a ? 'trip_id' then nullif(a ->> 'trip_id', '')::uuid else trip_id end,
          transaction_ids = case
            when a ? 'transaction_ids' then coalesce(
              (select array_agg(x::uuid) from jsonb_array_elements_text(a -> 'transaction_ids') x),
              '{}'
            )
            else transaction_ids
          end
        where id = result;
    else
      raise exception 'Unknown tool';
  end case;
  update change_log
    set status = 'applied', applied_at = now(), result_id = result
    where id = change_id;
  return result;
end
$$;

create function apply_review_change(change_id uuid) returns uuid
language plpgsql set search_path = public
as $$
declare
  entry change_log;
  a jsonb;
  result uuid;
  current_row jsonb;
begin
  select *
  into strict entry
  from change_log
  where id = change_id and status = 'pending'
  for update;
  a := entry.args;
  if entry.tool = 'save_card' then
    if a ->> 'id' is not null then
      select to_jsonb(c) into current_row from cards c where id = (a ->> 'id')::uuid for update;
      if current_row is null or current_row is distinct from entry.before then
        raise exception 'Card changed since it was read';
      end if;
      update cards
        set
          name = a ->> 'name',
          account_id = (a ->> 'account_id')::uuid,
          annual_fee_cents = (a ->> 'annual_fee_cents')::bigint,
          fee_date = (a ->> 'fee_date')::date,
          open_date = (a ->> 'open_date')::date,
          memo = coalesce(a ->> 'memo', ''),
          closed_on = (a ->> 'closed_on')::date,
          bonus_points = (a ->> 'bonus_points')::integer,
          bonus_program = coalesce(a ->> 'bonus_program', ''),
          bonus_on = (a ->> 'bonus_on')::date,
          bonus_min_spend_cents = (a ->> 'bonus_min_spend_cents')::bigint,
          bonus_deadline = (a ->> 'bonus_deadline')::date
        where id = (a ->> 'id')::uuid
        returning id into result;
    else
      insert into cards (
        name, account_id, annual_fee_cents, fee_date, open_date, memo, closed_on, bonus_points,
        bonus_program, bonus_on, bonus_min_spend_cents, bonus_deadline
      )
        values (
          a ->> 'name', (a ->> 'account_id')::uuid, (a ->> 'annual_fee_cents')::bigint,
          (a ->> 'fee_date')::date, (a ->> 'open_date')::date, coalesce(a ->> 'memo', ''),
          (a ->> 'closed_on')::date, (a ->> 'bonus_points')::integer,
          coalesce(a ->> 'bonus_program', ''), (a ->> 'bonus_on')::date,
          (a ->> 'bonus_min_spend_cents')::bigint, (a ->> 'bonus_deadline')::date
        )
        returning id into result;
    end if;
  elsif entry.tool = 'track_expected' then
    select to_jsonb(t)
    into current_row
    from transactions t
    where id = (a ->> 'purchase_id')::uuid
    for update;
    if current_row is null or current_row is distinct from entry.before then
      raise exception 'Purchase changed since it was read';
    end if;
    insert into followups (purchase_id, credit_id, expected_cents, due_on, memo, refund_kind)
      values (
        (a ->> 'purchase_id')::uuid, (a ->> 'credit_id')::uuid, (a ->> 'expected_cents')::bigint,
        (a ->> 'due_on')::date, a ->> 'memo', coalesce(a ->> 'refund_kind', 'refund')
      )
      returning id into result;
  elsif entry.tool = 'reconcile_receipt' then
    select jsonb_build_object('followup', to_jsonb(f), 'receipt', to_jsonb(t))
    into current_row
    from followups f, transactions t
    where f.id = (a ->> 'followup_id')::uuid and t.id = (a ->> 'transaction_id')::uuid
    for update;
    if current_row is null or current_row is distinct from entry.before then
      raise exception 'Receipt or follow-up changed since it was read';
    end if;
    result := reconcile_followup((a ->> 'followup_id')::uuid, (a ->> 'transaction_id')::uuid);
  elsif entry.tool = 'close_followup' then
    select to_jsonb(f) into current_row from followups f where id = (a ->> 'id')::uuid for update;
    if current_row is null or current_row is distinct from entry.before then
      raise exception 'Follow-up changed since it was read';
    end if;
    update followups
      set closed = (a ->> 'closed')::boolean
      where id = (a ->> 'id')::uuid
      returning id into result;
  elsif entry.tool = 'add_inquiries' then
    perform add_inquiries(a -> 'rows');
  elsif entry.tool = 'update_points_balances' then
    perform pg_advisory_xact_lock(hashtext('money-point-balances'));
    for current_row in select value from jsonb_array_elements(a -> 'programs') loop
      if current_row ->> 'id' is not null then
        if not exists(
          select 1
          from points_programs p
          where p.id = (current_row ->> 'id')::uuid and to_jsonb(p) = current_row -> 'before'
          for update
        ) then
          raise exception 'Points balance changed since it was read';
        end if;
        update points_programs
          set balance = (current_row ->> 'balance')::bigint, balance_updated_at = now()
          where id = (current_row ->> 'id')::uuid;
      else
        if exists(
          select 1 from points_programs where lower(name) = lower(current_row ->> 'program')
        ) then
          raise exception 'Program created since it was read';
        end if;
        insert into points_programs (name, balance, balance_updated_at)
          values (current_row ->> 'program', (current_row ->> 'balance')::bigint, now());
      end if;
    end loop;
  elsif entry.tool = 'settle_person' then
    result := settle_person(
      (a ->> 'person_id')::uuid, (a ->> 'date')::date, (a ->> 'transaction_id')::uuid,
      (a ->> 'expected_balance')::bigint, cash => coalesce((a ->> 'cash')::boolean, false)
    );
  elsif entry.tool in ('resolve_sync_match', 'dismiss_pending_sync_match') then
    select to_jsonb(r)
    into current_row
    from sync_match_reviews r
    where id = (a ->> 'review_id')::uuid
    for update;
    if current_row is null or current_row is distinct from entry.before then
      raise exception 'Sync review changed since it was read';
    end if;
    if entry.tool = 'resolve_sync_match' then
      result := resolve_sync_match((a ->> 'review_id')::uuid, (a ->> 'candidate_id')::uuid);
    else
      perform dismiss_pending_sync_match((a ->> 'review_id')::uuid);
    end if;
  else
    raise exception 'Unknown review tool';
  end if;
  update change_log
    set status = 'applied', applied_at = now(), result_id = result
    where id = change_id;
  return result;
end
$$;

create function apply_payment_change(change_id uuid) returns uuid
language plpgsql set search_path = public
as $$
declare
  entry change_log;
  a jsonb;
  current_row jsonb;
  result uuid;
begin
  select *
  into strict entry
  from change_log
  where id = change_id and status = 'pending'
  for update;
  a := entry.args;
  if entry.tool = 'save_card_statement' then
    if a ->> 'id' is not null then
      select to_jsonb(s)
      into current_row
      from card_statements s
      where id = (a ->> 'id')::uuid
      for update;
      if current_row is null or current_row is distinct from entry.before then
        raise exception 'Statement changed since it was read';
      end if;
      update card_statements
        set
          account_id = (a ->> 'account_id')::uuid,
          closes_on = (a ->> 'closes_on')::date,
          due_on = (a ->> 'due_on')::date,
          balance_cents = (a ->> 'balance_cents')::bigint,
          autopay = a ->> 'autopay',
          memo = a ->> 'memo'
        where id = (a ->> 'id')::uuid
        returning id into result;
    else
      insert into card_statements (account_id, closes_on, due_on, balance_cents, autopay, memo)
        values (
          (a ->> 'account_id')::uuid, (a ->> 'closes_on')::date, (a ->> 'due_on')::date,
          (a ->> 'balance_cents')::bigint, a ->> 'autopay', a ->> 'memo'
        )
        returning id into result;
    end if;
  elsif entry.tool = 'save_card_payment' then
    select to_jsonb(s)
    into current_row
    from card_statements s
    where id = (a ->> 'statement_id')::uuid
    for update;
    if current_row is null or current_row is distinct from a -> 'statement_before' then
      raise exception 'Statement changed since it was read';
    end if;
    if a ->> 'id' is not null then
      select to_jsonb(p)
      into current_row
      from card_payments p
      where id = (a ->> 'id')::uuid
      for update;
      if current_row is null or current_row is distinct from entry.before then
        raise exception 'Payment changed since it was read';
      end if;
      if current_row ->> 'statement_id' is distinct from a ->> 'statement_id' then
        raise exception 'Cannot move payment between statements';
      end if;
    end if;

    -- Include posted evidence in the stale check; equal amounts alone never prove a payment.
    if a ->> 'card_transaction_id' is not null then
      select to_jsonb(t)
      into current_row
      from transactions t
      where id = (a ->> 'card_transaction_id')::uuid
      for update;
      if current_row is null or current_row is distinct from a -> 'card_before' then
        raise exception 'Card receipt changed since it was read';
      end if;
    end if;
    if a ->> 'bank_transaction_id' is not null then
      select to_jsonb(t)
      into current_row
      from transactions t
      where id = (a ->> 'bank_transaction_id')::uuid
      for update;
      if current_row is null or current_row is distinct from a -> 'bank_before' then
        raise exception 'Bank receipt changed since it was read';
      end if;
    end if;
    if a ->> 'id' is not null then
      update card_payments
        set
          amount_cents = (a ->> 'amount_cents')::bigint,
          scheduled_on = (a ->> 'scheduled_on')::date,
          scheduled = (a ->> 'scheduled')::boolean,
          funding_account_id = (a ->> 'funding_account_id')::uuid,
          card_transaction_id = (a ->> 'card_transaction_id')::uuid,
          bank_transaction_id = (a ->> 'bank_transaction_id')::uuid,
          memo = a ->> 'memo'
        where id = (a ->> 'id')::uuid
        returning id into result;
    else
      insert into card_payments (
        statement_id, amount_cents, scheduled_on, scheduled, funding_account_id,
        card_transaction_id, bank_transaction_id, memo
      )
        values (
          (a ->> 'statement_id')::uuid, (a ->> 'amount_cents')::bigint,
          (a ->> 'scheduled_on')::date, (a ->> 'scheduled')::boolean,
          (a ->> 'funding_account_id')::uuid, (a ->> 'card_transaction_id')::uuid,
          (a ->> 'bank_transaction_id')::uuid, a ->> 'memo'
        )
        returning id into result;
    end if;
  else
    raise exception 'Unknown payment tool';
  end if;
  update change_log
    set status = 'applied', applied_at = now(), result_id = result
    where id = change_id;
  return result;
end
$$;

create function apply_wallet_change(change_id uuid) returns uuid
language plpgsql set search_path = public
as $$
declare
  entry change_log;
  a jsonb;
  result uuid;
  ids uuid[];
  target_table text;
  current_row jsonb;
  field text;
begin
  select * into entry from change_log where id = change_id for update;
  if not found then
    raise exception 'Change not found';
  end if;
  if entry.status = 'applied' then
    return entry.result_id;
  end if;
  a := entry.args;
  if a ->> 'id' is not null
    and entry.tool in ('save_travel_credit', 'save_trip', 'save_trip_item', 'save_card_benefit') then
    target_table := case entry.tool
      when 'save_travel_credit' then 'travel_credits'
      when 'save_trip' then 'trips'
      when 'save_trip_item' then 'trip_items'
      else 'card_credits'
    end;
    execute format(
      'select to_jsonb(t) from %I t where id=$1 for update', target_table
    ) into current_row using (a ->> 'id')::uuid;
    if current_row is null then
      raise exception 'That record no longer exists';
    end if;
    if entry.before is null then
      raise exception 'Read this record before editing it';
    end if;
    for field in select jsonb_object_keys(a) loop
      if field <> 'id'
        and current_row ? field
        and (entry.before -> field is distinct from current_row -> field) then
        raise exception 'This field changed elsewhere: %. Read the record and retry.', field;
      end if;
    end loop;
    if entry.tool = 'save_trip_item'
      and a ? 'trip_id'
      and a -> 'trip_id' is distinct from current_row -> 'trip_id' then
      raise exception 'Items cannot move between trips';
    end if;
    a := current_row || a;
    if entry.tool = 'save_trip' and (a ? 'add_transactions' or a ? 'remove_transactions') then
      a := a || jsonb_build_object(
        'transaction_ids',
          set_trip_transactions(
            (a ->> 'id')::uuid,
            array(select x::uuid from jsonb_array_elements_text(a -> 'add_transactions') x),
            array(select x::uuid from jsonb_array_elements_text(a -> 'remove_transactions') x)
          )
      );
    end if;
    update change_log set before = current_row where id = change_id;
  end if;
  case entry.tool
    when 'save_travel_credit' then
      if a ->> 'id' is null then
        insert into travel_credits (
          issuer, owner, document, kind, amount_cents, cost_cents, issued_on, expires_on,
          from_flight_id, memo, type, name, restrictions, transaction_id, trip_id, expiry_status,
          card_id
        )
          values (
            a ->> 'issuer', coalesce(a ->> 'owner', 'Me'), coalesce(a ->> 'document', ''),
            a ->> 'kind', (a ->> 'amount_cents')::bigint, (a ->> 'cost_cents')::bigint,
            (a ->> 'issued_on')::date, (a ->> 'expires_on')::date, (a ->> 'from_flight_id')::uuid,
            coalesce(a ->> 'memo', ''), coalesce(a ->> 'type', 'travel'),
            coalesce(a ->> 'name', ''), coalesce(a ->> 'restrictions', ''),
            (a ->> 'transaction_id')::uuid, (a ->> 'trip_id')::uuid,
            coalesce(a ->> 'expiry_status', 'unknown'), (a ->> 'card_id')::uuid
          )
          returning id into result;
      else
        update travel_credits
          set
            issuer = a ->> 'issuer',
            owner = a ->> 'owner',
            document = a ->> 'document',
            kind = a ->> 'kind',
            amount_cents = (a ->> 'amount_cents')::bigint,
            cost_cents = (a ->> 'cost_cents')::bigint,
            issued_on = (a ->> 'issued_on')::date,
            expires_on = (a ->> 'expires_on')::date,
            from_flight_id = (a ->> 'from_flight_id')::uuid,
            memo = a ->> 'memo',
            type = coalesce(a ->> 'type', type),
            name = coalesce(a ->> 'name', name),
            restrictions = coalesce(a ->> 'restrictions', restrictions),
            transaction_id = case
              when a ? 'transaction_id' then (a ->> 'transaction_id')::uuid
              else transaction_id
            end,
            trip_id = case when a ? 'trip_id' then (a ->> 'trip_id')::uuid else trip_id end,
            card_id = case when a ? 'card_id' then (a ->> 'card_id')::uuid else card_id end,
            expiry_status = coalesce(a ->> 'expiry_status', expiry_status)
          where id = (a ->> 'id')::uuid
          returning id into result;
        if result is null then
          raise exception 'That credit no longer exists';
        end if;
      end if;
    when 'record_credit_use' then
      insert into travel_credit_uses (
        credit_id, flight_id, amount_cents, used_on, memo, trip_id, transaction_id,
        avoidable_premium_cents, expense_category
      )
        values (
          (a ->> 'credit_id')::uuid, (a ->> 'flight_id')::uuid, (a ->> 'amount_cents')::bigint,
          (a ->> 'used_on')::date, coalesce(a ->> 'memo', ''), (a ->> 'trip_id')::uuid,
          (a ->> 'transaction_id')::uuid, (a ->> 'avoidable_premium_cents')::bigint,
          nullif(btrim(a ->> 'expense_category'), '')
        )
        returning id into result;
    when 'delete_travel_credit' then
      delete from travel_credits where id = (a ->> 'id')::uuid returning id into result;
    when 'delete_credit_use' then
      delete from travel_credit_uses where id = (a ->> 'id')::uuid returning id into result;
    when 'save_trip' then
      ids := coalesce(
        (select array_agg(x::uuid) from jsonb_array_elements_text(a -> 'transaction_ids') x), '{}'
      );
      if a ->> 'id' is null then
        insert into trips (name, destination, starts_on, ends_on, cancelled, memo, transaction_ids)
          values (
            a ->> 'name', coalesce(a ->> 'destination', ''), (a ->> 'starts_on')::date,
            (a ->> 'ends_on')::date, coalesce((a ->> 'cancelled')::boolean, false),
            coalesce(a ->> 'memo', ''), ids
          )
          returning id into result;
      else
        update trips
          set
            name = a ->> 'name',
            destination = a ->> 'destination',
            starts_on = (a ->> 'starts_on')::date,
            ends_on = (a ->> 'ends_on')::date,
            cancelled = (a ->> 'cancelled')::boolean,
            memo = a ->> 'memo',
            transaction_ids = ids
          where id = (a ->> 'id')::uuid
          returning id into result;
        if result is null then
          raise exception 'That trip no longer exists';
        end if;
      end if;
    when 'delete_trip' then
      delete from trips where id = (a ->> 'id')::uuid returning id into result;
    when 'save_trip_item' then
      if a ->> 'id' is null then
        insert into trip_items (
          trip_id, kind, title, starts_on, start_time, ends_on, confirmation, address, memo,
          cash_cents, points, program, transaction_id
        )
          values (
            (a ->> 'trip_id')::uuid, a ->> 'kind', a ->> 'title', (a ->> 'starts_on')::date,
            (a ->> 'start_time')::time, (a ->> 'ends_on')::date, coalesce(a ->> 'confirmation', ''),
            coalesce(a ->> 'address', ''), coalesce(a ->> 'memo', ''), (a ->> 'cash_cents')::bigint,
            (a ->> 'points')::integer, coalesce(a ->> 'program', ''), (a ->> 'transaction_id')::uuid
          )
          returning id into result;
      else
        update trip_items
          set
            kind = a ->> 'kind',
            title = a ->> 'title',
            starts_on = (a ->> 'starts_on')::date,
            start_time = (a ->> 'start_time')::time,
            ends_on = (a ->> 'ends_on')::date,
            confirmation = a ->> 'confirmation',
            address = a ->> 'address',
            memo = a ->> 'memo',
            cash_cents = (a ->> 'cash_cents')::bigint,
            points = (a ->> 'points')::integer,
            program = a ->> 'program',
            transaction_id = (a ->> 'transaction_id')::uuid
          where id = (a ->> 'id')::uuid
          returning id into result;
        if result is null then
          raise exception 'That itinerary item no longer exists';
        end if;
      end if;
    when 'delete_trip_item' then
      delete from trip_items where id = (a ->> 'id')::uuid returning id into result;
    when 'save_card_benefit' then
      if a ->> 'id' is null then
        insert into card_credits (card_id, name, amount_cents, period, resets, memo)
          values (
            (a ->> 'card_id')::uuid, a ->> 'name', (a ->> 'amount_cents')::bigint, a ->> 'period',
            coalesce(a ->> 'resets', 'calendar'), coalesce(a ->> 'memo', '')
          )
          returning id into result;
      else
        update card_credits
          set
            name = a ->> 'name',
            amount_cents = (a ->> 'amount_cents')::bigint,
            period = a ->> 'period',
            resets = a ->> 'resets',
            memo = a ->> 'memo'
          where id = (a ->> 'id')::uuid
          returning id into result;
        if result is null then
          raise exception 'That benefit no longer exists';
        end if;
      end if;
    when 'record_benefit_use' then
      insert into credit_uses (credit_id, date, amount_cents, transaction_id)
        values (
          (a ->> 'credit_id')::uuid, (a ->> 'date')::date, (a ->> 'amount_cents')::bigint,
          (a ->> 'transaction_id')::uuid
        )
        returning id into result;
    else
      raise exception 'Unknown credit tool %', entry.tool;
  end case;
  if result is null then
    raise exception 'Nothing to change';
  end if;
  update change_log
    set status = 'applied', applied_at = now(), result_id = result
    where id = change_id;
  return result;
end
$$;

create function apply_tracker_change(change_id uuid) returns uuid
language plpgsql set search_path = public
as $$
declare
  entry change_log;
  a jsonb;
  x jsonb;
  t transactions;
  result uuid;
  f text;
  tgt text;
  n int;
begin
  select * into entry from change_log where id = change_id for update;
  if not found then
    raise exception 'Change not found';
  end if;
  if entry.status = 'applied' then
    return entry.result_id;
  end if;
  a := entry.args;
  case entry.tool
    when 'rename_category' then
      perform rename_category_tree(
        a ->> 'from', a ->> 'to', coalesce((a ->> 'merge')::boolean, false)
      );
    when 'allocate_shared_expense' then
      select * into t from transactions where id = (a ->> 'transaction_id')::uuid for update;
      if not found or t.amount_cents >= 0 then
        raise exception 'Pick a purchase (a negative transaction)';
      end if;
      for x in select value from jsonb_array_elements(a -> 'shares') loop
        -- one IOU per person per purchase: running it again updates the amount
        update ious
          set amount_cents = (x ->> 'amount_cents')::bigint
          where transaction_id = t.id
            and person_id = ensure_named_record('people', x ->> 'person')
            and payment_id is null
            and not pledge
            and amount_cents > 0
          returning id into result;
        if result is null then
          insert into ious (person_id, amount_cents, date, memo, transaction_id)
            values (
              ensure_named_record('people', x ->> 'person'), (x ->> 'amount_cents')::bigint, t.date,
              coalesce(nullif(a ->> 'memo', ''), t.memo), t.id
            )
            returning id into result;
        end if;
        result := null;
      end loop;
      result := t.id;

      -- earlier shares for other people are kept, so check the purchase's total, not this call's
      if (
        select coalesce(sum(amount_cents), 0)
        from ious
        where transaction_id = t.id and amount_cents > 0 and payment_id is null and not pledge
      ) > -t.amount_cents then
        raise exception 'Shares add up to more than the purchase';
      end if;
    when 'update_account_sync' then
      update accounts
        set
          sync_start = case
            when a ? 'sync_start' then (a ->> 'sync_start')::date
            else sync_start
          end,
          include_pending = coalesce((a ->> 'include_pending')::boolean, include_pending)
        where id = (a ->> 'account_id')::uuid
        returning id into result;
      if result is null then
        raise exception 'Account not found';
      end if;
    else
      raise exception 'Unknown tracker tool %', entry.tool;
  end case;
  update change_log
    set status = 'applied', applied_at = now(), result_id = result
    where id = change_id;
  return result;
end
$$;

create function apply_repayment_change(change_id uuid) returns uuid
language plpgsql set search_path = public
as $$
declare
  entry change_log;
  a jsonb;
  t transactions;
  result uuid;
  x jsonb;
begin
  select * into entry from change_log where id = change_id for update;
  if not found then
    raise exception 'Change not found';
  end if;
  if entry.status = 'applied' then
    return entry.result_id;
  end if;
  a := entry.args;
  if entry.tool = 'undo_match' then
    select * into t from transactions where id = (a ->> 'id')::uuid for update;
    if not found then
      raise exception 'No transaction %', a ->> 'id';
    end if;
    if t.manual_date is null then
      raise exception 'This transaction was not merged';
    end if;

    -- your entry goes back to its own date; the bank row comes back as its own transaction
    update transactions
      set
        date = t.manual_date,
        source = 'manual',
        source_id = null,
        description = null,
        matched_at = null,
        manual_date = null,
        pending = false
      where id = t.id;
    insert into transactions (
      account_id, date, amount_cents, memo, description, source, source_id, pending
    )
      values (
        t.account_id, t.date, t.amount_cents, coalesce(t.description, t.memo), t.description,
        'simplefin', t.source_id, t.pending
      );
    result := t.id;
  elsif entry.tool = 'record_repayment' then
    -- one negative IOU row per purchase it pays; validate_iou checks the amounts
    if not coalesce((a ->> 'cash')::boolean, false) then
      select * into t from transactions where id = (a ->> 'payment_id')::uuid;
      if not found then
        raise exception 'No transaction %', a ->> 'payment_id';
      end if;
    end if;
    for x in select value from jsonb_array_elements(a -> 'allocations') loop
      insert into ious (person_id, amount_cents, date, memo, transaction_id, payment_id, cash)
        values (
          ensure_named_record('people', a ->> 'person'),
          - (x ->> 'amount_cents')::bigint,
          coalesce(t.date, (a ->> 'date')::date, (now() at time zone 'America/Los_Angeles')::date),
          case
            when t.id is null then 'Paid back in cash: '
            else 'Paid back: '
          end || (select memo from transactions where id = (x ->> 'purchase_id')::uuid),
          (x ->> 'purchase_id')::uuid,
          t.id,
          t.id is null
        )
        returning id
        into result;
    end loop;
    result := coalesce(t.id, result);
  elsif entry.tool = 'add_pledge' then
    insert into ious (person_id, amount_cents, date, memo, transaction_id, pledge)
      values (
        ensure_named_record('people', a ->> 'person'), (a ->> 'amount_cents')::bigint,
        (a ->> 'date')::date, coalesce(a ->> 'memo', ''), (a ->> 'transaction_id')::uuid, true
      )
      returning id into result;
  else
    raise exception 'Unknown tool %', entry.tool;
  end if;
  update change_log
    set status = 'applied', applied_at = now(), result_id = result
    where id = change_id;
  return result;
end
$$;

create function apply_removal(change_id uuid) returns uuid
language plpgsql set search_path = public
as $$
declare
  entry change_log;
  result uuid;
begin
  select * into entry from change_log where id = change_id for update;
  if not found then
    raise exception 'Change not found';
  end if;
  if entry.status = 'applied' then
    return entry.result_id;
  end if;
  result := remove_tracker_item(entry.args ->> 'kind', entry.args ->> 'name');
  update change_log
    set status = 'applied', applied_at = now(), result_id = result
    where id = change_id;
  return result;
end
$$;

create function apply_setting_change(change_id uuid) returns uuid
language plpgsql set search_path = public
as $$
declare
  entry change_log;
begin
  select * into entry from change_log where id = change_id for update;
  if not found then
    raise exception 'Change not found';
  end if;
  if entry.status = 'applied' then
    return null;
  end if;
  if entry.args ? 'refunds_in_purchase_month' then
    update app_settings
      set refunds_in_purchase_month = (entry.args ->> 'refunds_in_purchase_month')::boolean;
  end if;
  if entry.args ? 'show_completed_followups' then
    update app_settings
      set show_completed_followups = (entry.args ->> 'show_completed_followups')::boolean;
  end if;
  update change_log set status = 'applied', applied_at = now() where id = change_id;
  return null;
end
$$;

create function edit_record_now(p_table text, p_id uuid, p_patch jsonb, p_before jsonb) returns uuid
language plpgsql set search_path = public
as $$
declare
  allowed text[];
  k text;
  current_row jsonb;
  assignments text;
  log_id uuid;
begin
  allowed := case p_table
    when 'travel_credit_uses' then array[
      'amount_cents', 'used_on', 'flight_id', 'trip_id', 'memo', 'avoidable_premium_cents',
      'expense_category'
    ]
    when 'credit_uses' then array['amount_cents', 'date']
    when 'inquiries' then array['date', 'bureau', 'card_id', 'card_name', 'memo']
    when 'people' then array['name']
    when 'ious' then array['amount_cents', 'date', 'memo']
    when 'followups' then array['expected_cents', 'due_on', 'memo']
    else null
  end;
  if allowed is null
    or jsonb_typeof(p_patch) is distinct from 'object'
    or p_patch = '{}'::jsonb
    or jsonb_typeof(p_before) is distinct from 'object' then
    raise exception 'Invalid edit';
  end if;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any(allowed)) or not (p_before ? k) then
      raise exception 'Invalid field %', k;
    end if;
  end loop;
  if p_table = 'people'
    and p_patch ? 'name'
    and (length(trim(p_patch ->> 'name')) not between 1 and 200 or p_patch ->> 'name' is null) then
    raise exception 'Name must be 1 to 200 characters';
  end if;
  execute format(
    'select to_jsonb(t) from public.%I t where id=$1 for update', p_table
  ) into current_row using p_id;
  if current_row is null then
    raise exception 'That record no longer exists';
  end if;
  for k in select jsonb_object_keys(p_patch) loop
    if current_row -> k is distinct from p_before -> k then
      raise exception 'That record changed; read it again before editing';
    end if;
  end loop;
  select string_agg(
    format('%1$I=(jsonb_populate_record(null::public.%2$I,$1)).%1$I', key, p_table), ','
  )
  into assignments
  from jsonb_object_keys(p_patch) as key;
  execute format('update public.%I set %s where id=$2', p_table, assignments) using p_patch, p_id;
  insert into change_log (tool, args, summary, status, applied_at, "before", result_id)
    values (
      'edit_' || p_table, jsonb_build_object('id', p_id, 'changes', p_patch), 'Edit ' || p_table,
      'applied', now(), current_row, p_id
    )
    returning id into log_id;
  return log_id;
end
$$;

create function edit_transactions_now(p_changes jsonb) returns jsonb
language plpgsql set search_path = public
as $$
declare
  x jsonb;
  t transactions;
  p transactions;
  logged jsonb := '[]';
  n integer;
  prev jsonb;
  applied jsonb;
  log_id uuid;
  new_tags text[];
  item text;
  k text;
  before_row jsonb;
  after_row jsonb;
  links jsonb;
  fields constant text[] := array[
    'memo', 'note', 'category', 'spending_type', 'date', 'amount_cents', 'account_id', 'refund_of',
    'refund_kind'
  ];
  tag_keys constant text[] := array['tags', 'add_tags', 'remove_tags'];
  undo_fields constant text[] := array[
    'memo', 'note', 'category', 'spending_type', 'date', 'amount_cents', 'account_id', 'refund_of',
    'refund_kind', 'tags'
  ];
begin
  if p_changes is null
    or jsonb_typeof(p_changes) <> 'array'
    or jsonb_array_length(p_changes) not between 1 and 200 then
    raise exception 'Send 1 to 200 changes';
  end if;
  if (
    select count(distinct value ->> 'id') from jsonb_array_elements(p_changes)
  ) <> jsonb_array_length(p_changes) then
    raise exception 'Each transaction once';
  end if;
  perform id
    from transactions
    where id in (select (value ->> 'id')::uuid from jsonb_array_elements(p_changes))
    order by id
    for update;
  get diagnostics n = row_count;
  if n <> jsonb_array_length(p_changes) then
    raise exception 'Some of those transactions no longer exist; search again';
  end if;
  for x in select value from jsonb_array_elements(p_changes) loop
    select * into t from transactions where id = (x ->> 'id')::uuid;
    prev := (
      select coalesce(jsonb_object_agg(f, to_jsonb(t) -> f), '{}') from unnest(fields) f where x ? f
    );
    if x ? 'refund_of' then
      prev := prev || jsonb_build_object(
        'refund_kind', t.refund_kind, 'spending_type', t.spending_type
      );
    end if;
    if x ?| tag_keys then
      prev := prev || jsonb_build_object('tags', to_jsonb(t) -> 'tags');
    end if;
    if x ? 'reimburses' then
      links := x -> 'reimburses';
      if jsonb_typeof(links) <> 'array'
        or jsonb_array_length(links) > 50
        or exists(
          select 1
          from jsonb_array_elements(links) e
          where jsonb_typeof(e -> 'purchase_id') <> 'string'
            or jsonb_typeof(e -> 'amount_cents') <> 'number'
            or (e ->> 'amount_cents')::numeric <= 0
            or (e ->> 'amount_cents')::numeric <> trunc((e ->> 'amount_cents')::numeric)
        ) then
        raise exception 'Each reimbursement needs a purchase_id and a positive amount (at most 50)';
      end if;
      perform id
        from transactions
        where id in (select (e ->> 'purchase_id')::uuid from jsonb_array_elements(links) e)
        order by id
        for update;
      prev := prev || jsonb_build_object('reimburses', reimbursement_link_set(t.id));
    end if;
    if prev = '{}' then
      raise exception 'Nothing to change for %', x ->> 'id';
    end if;
    before_row := to_jsonb(t);
    if x ? 'refund_of' and x ->> 'refund_of' is not null then
      if (x ->> 'refund_of')::uuid = t.id then
        raise exception 'A transaction can''t refund itself';
      end if;
      if t.amount_cents <= 0 then
        raise exception '% (%) is money out; only money that came in can pay back a purchase',
          t.memo, t.date;
      end if;
      select * into p from transactions where id = (x ->> 'refund_of')::uuid;
      if not found or p.amount_cents >= 0 then
        raise exception 'refund_of must be a purchase (a negative transaction)';
      end if;
    end if;
    if x ?| tag_keys then
      new_tags := case when x ? 'tags' then '{}' else coalesce(t.tags, '{}') end;
      for item in
        select btrim(v)
        from jsonb_array_elements_text(
          coalesce(x -> 'tags', '[]') || coalesce(x -> 'add_tags', '[]')
        ) v
      loop
        if item = '' or length(item) > 50 then
          raise exception 'Tags must have 1 to 50 characters';
        end if;
        if not exists(select 1 from unnest(new_tags) g where lower(g) = lower(item)) then
          new_tags := array_append(new_tags, item);
        end if;
      end loop;
      new_tags := array(
        select g
        from unnest(new_tags) with ordinality s(g, pos)
        where not exists(
          select 1
          from jsonb_array_elements_text(coalesce(x -> 'remove_tags', '[]')) r
          where lower(btrim(r)) = lower(g)
        )
        order by pos
      );
    end if;
    update transactions
      set
        memo = case when x ? 'memo' then x ->> 'memo' else memo end,
        note = case when x ? 'note' then nullif(x ->> 'note', '') else note end,
        category = case
          when x ? 'category' then nullif(btrim(x ->> 'category'), '')
          else category
        end,
        spending_type = case
          when x ? 'spending_type' then x ->> 'spending_type'
          else spending_type
        end,
        date = case when x ? 'date' then (x ->> 'date')::date else date end,
        amount_cents = case
          when x ? 'amount_cents' then (x ->> 'amount_cents')::bigint
          else amount_cents
        end,
        account_id = case when x ? 'account_id' then (x ->> 'account_id')::uuid else account_id end,
        refund_of = case when x ? 'refund_of' then (x ->> 'refund_of')::uuid else refund_of end,
        refund_kind = case
          when x ? 'refund_of' and x ->> 'refund_of' is null then null
          when x ? 'refund_kind' then x ->> 'refund_kind'
          when x ? 'refund_of' then coalesce(refund_kind, 'refund')
          else refund_kind
        end,
        tags = case when x ?| tag_keys then new_tags else tags end
      where id = t.id;
    if x ? 'reimburses' then
      delete from reimbursement_links where deposit_id = t.id;
      insert into reimbursement_links (deposit_id, purchase_id, amount_cents)
        select t.id, (e ->> 'purchase_id')::uuid, (e ->> 'amount_cents')::bigint
        from jsonb_array_elements(x -> 'reimburses') e;
    end if;
    select * into t from transactions where id = (x ->> 'id')::uuid;
    after_row := to_jsonb(t) || case
      when x ? 'reimburses' then jsonb_build_object('reimburses', reimbursement_link_set(t.id))
      else '{}'
    end;
    for k in select unnest(undo_fields) loop
      if before_row -> k is distinct from after_row -> k then
        prev := prev || jsonb_build_object(k, before_row -> k);
      end if;
    end loop;
    applied := (
      select coalesce(jsonb_object_agg(j.key, after_row -> j.key), '{}')
      from jsonb_object_keys(prev) as j(key)
    );
    logged := logged || (x || jsonb_build_object('before', prev, 'after', applied));
  end loop;
  insert into change_log (tool, args, summary, status, applied_at)
    values (
      'edit_transactions', jsonb_build_object('changes', logged),
      format('Edited %s transaction(s)', n), 'applied', now()
    )
    returning id into log_id;
  return jsonb_build_object('updated', n, 'log', log_id);
end
$$;

create function bulk_transaction_action(
  p_ids uuid[],
  p_action text,
  p_category text default null,
  p_tags text[] default null,
  p_tag_mode text default 'add',
  p_confirm_delete boolean default false
) returns integer
language plpgsql set search_path = public
as $$
declare
  n integer;
  before_rows jsonb;
  labels text[];
  item text;
begin
  if cardinality(p_ids) is null
    or cardinality(p_ids) not between 1 and 200
    or array_position(p_ids, null) is not null
    or (select count(distinct id) from unnest(p_ids) id) <> cardinality(p_ids) then
    raise exception 'Select 1 to 200 distinct transactions';
  end if;
  if p_action is null or p_action not in ('category', 'tags', 'delete') then
    raise exception 'Unknown bulk action';
  end if;
  if p_action = 'delete' and not coalesce(p_confirm_delete, false) then
    raise exception 'Confirm deletion first';
  end if;
  if p_action = 'category' and (p_category is null or length(btrim(p_category)) > 200) then
    raise exception 'Choose a category (empty clears it)';
  end if;
  if p_action = 'tags' then
    if p_tags is null
      or cardinality(p_tags) > 20
      or p_tag_mode is null
      or p_tag_mode not in ('add', 'remove', 'replace') then
      raise exception 'Choose valid tags and an edit mode';
    end if;
    labels := '{}';
    foreach item in array p_tags loop
      if item is null or length(btrim(item)) not between 1 and 50 then
        raise exception 'Tags must contain 1 to 50 characters';
      end if;
      if not exists(select 1 from unnest(labels) x where lower(x) = lower(btrim(item))) then
        labels := array_append(labels, btrim(item));
      end if;
    end loop;
    if cardinality(labels) = 0 and p_tag_mode <> 'replace' then
      raise exception 'Enter at least one tag';
    end if;
  end if;
  perform id from transactions where id = any(p_ids) order by id for update;
  get diagnostics n = row_count;
  if n <> cardinality(p_ids) then
    raise exception 'Some selected transactions changed or are no longer available; refresh the list';
  end if;
  select jsonb_agg(to_jsonb(t) order by id)
  into before_rows
  from transactions t
  where id = any(p_ids);
  if p_action = 'category' then
    update transactions set category = nullif(btrim(p_category), '') where id = any(p_ids);
  elsif p_action = 'delete' then
    delete from transactions where id = any(p_ids);
  else
    update transactions t
      set tags = case p_tag_mode
        when 'replace' then labels
        when 'remove' then array(
          select tag
          from unnest(coalesce(t.tags, '{}')) with ordinality existing(tag, pos)
          where not exists(select 1 from unnest(labels) l where lower(l) = lower(tag))
          order by pos
        )
        else coalesce(t.tags, '{}') || array(
          select l
          from unnest(labels) with ordinality incoming(l, pos)
          where not exists(
            select 1 from unnest(coalesce(t.tags, '{}')) tag where lower(l) = lower(tag)
          )
          order by pos
        )
      end
      where id = any(p_ids);
  end if;
  insert into change_log (tool, args, summary, status, applied_at, "before")
    values (
      'bulk_transaction_action',
      jsonb_build_object(
        'ids', p_ids, 'action', p_action, 'category', p_category, 'tags', labels,
        'tag_mode', p_tag_mode
      ),
      format('%s %s transaction(s)', p_action, n),
      'applied',
      now(),
      before_rows
    );
  return n;
end
$$;

create function set_transaction_splits(
  p_id uuid,
  p_allocations jsonb,
  p_before jsonb,
  p_amount_cents bigint
) returns jsonb
language plpgsql set search_path = public
as $$
declare
  t transactions;
  prev jsonb;
  saved jsonb;
  x jsonb;
  pos integer := 0;
  log_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('category-tree', 0));
  select * into t from transactions where id = p_id for update;
  if not found then
    raise exception 'That transaction no longer exists. Your draft is still here.';
  end if;
  prev := split_snapshot(p_id);
  if prev is distinct from p_before or t.amount_cents is distinct from p_amount_cents then
    raise exception 'This transaction or its splits changed elsewhere. Refresh before retrying; your draft is still here.';
  end if;
  if jsonb_typeof(p_allocations) is distinct from 'array'
    or jsonb_array_length(p_allocations) > 100 then
    raise exception 'Send an array of at most 100 allocations';
  end if;
  if jsonb_array_length(p_allocations) = 1 then
    raise exception 'Use at least two allocations, or remove the split';
  end if;
  delete from transaction_allocations where transaction_id = p_id;
  for x in select value from jsonb_array_elements(p_allocations) loop
    if jsonb_typeof(x -> 'amount_cents') is distinct from 'number'
      or (x ->> 'amount_cents') !~ '^[0-9]+$' then
      raise exception 'Allocation amounts must be positive integer cents';
    end if;
    insert into transaction_allocations (
      transaction_id, position, category, amount_cents, description
    )
      values (
        p_id, pos, btrim(x ->> 'category'), (x ->> 'amount_cents')::bigint,
        coalesce(x ->> 'description', '')
      );
    pos := pos + 1;
  end loop;
  perform check_category_allocations(p_id);
  saved := split_snapshot(p_id);
  insert into change_log (tool, args, summary, "before", status, applied_at)
    values (
      'set_transaction_splits',
      jsonb_build_object('transaction_id', p_id, 'allocations', saved),
      case
        when pos = 0 then 'Removed category split'
        else format('Saved %s category allocations', pos)
      end,
      prev,
      'applied',
      now()
    )
    returning id into log_id;
  return jsonb_build_object('allocations', saved, 'log', log_id);
end
$$;

create function rename_category_tree(p_from text, p_to text, p_merge boolean) returns void
language plpgsql set search_path = public
as $$
declare
  f text := btrim(p_from);
  tgt text := btrim(p_to);
  moved jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('category-tree', 0));
  if f = '' or tgt = '' or f = tgt then
    raise exception 'Choose different category names';
  end if;
  if left(lower(tgt), length(f) + 1) = lower(f) || ':' then
    raise exception 'Cannot move a category into its own descendant';
  end if;
  if not p_merge
    and lower(f) <> lower(tgt)
    and exists(
      select 1
      from (
        select category name from transactions union select category from transaction_allocations
      ) s
      join (
        select category name from transactions union select category from transaction_allocations
      ) d on lower(d.name) = lower(tgt || substr(s.name, length(f) + 1))
      where (lower(s.name) = lower(f) or left(lower(s.name), length(f) + 1) = lower(f) || ':')
        and not (lower(d.name) = lower(f) or left(lower(d.name), length(f) + 1) = lower(f) || ':')
    ) then
    raise exception 'Destination category already exists; merge instead';
  end if;
  update transaction_allocations
    set category = tgt || substr(category, length(f) + 1)
    where lower(category) = lower(f) or left(lower(category), length(f) + 1) = lower(f) || ':';
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', id, 'vals', jsonb_build_object('category', category),
        'after', jsonb_build_object('category', tgt || substr(category, length(f) + 1))
      )
    ),
    '[]'
  )
  into moved
  from transactions
  where lower(category) = lower(f) or left(lower(category), length(f) + 1) = lower(f) || ':';
  update transactions
    set category = tgt || substr(category, length(f) + 1)
    where lower(category) = lower(f) or left(lower(category), length(f) + 1) = lower(f) || ':';
  if jsonb_array_length(moved) > 0 then
    insert into change_log (tool, args, summary, status, applied_at, "before")
      values (
        'category_move',
        jsonb_build_object('from', f, 'to', tgt, 'merge', p_merge),
        format(
          '%s %s transaction(s) from %s to %s', case when p_merge then 'Merged' else 'Moved' end,
          jsonb_array_length(moved), f, tgt
        ),
        'applied',
        now(),
        moved
      );
  end if;
end
$$;

create function merge_categories_now(p_sources text[], p_target text) returns void
language plpgsql set search_path = public
as $$
declare
  f text;
begin
  if cardinality(p_sources) not between 1 and 20 then
    raise exception 'Choose 1 to 20 categories';
  end if;
  foreach f in array p_sources loop
    perform log_and_apply(
      'apply_tracker_change', 'rename_category',
      jsonb_build_object('from', f, 'to', p_target, 'merge', true),
      'Merge ' || f || ' into ' || p_target, null
    );
  end loop;
end
$$;

create function undo_logged_change(p_id uuid) returns integer
language plpgsql set search_path = public
as $$
declare
  entry change_log;
  items jsonb;
  item jsonb;
  vals jsonb;
  expected jsonb;
  cur transactions;
  cur_vals jsonb;
  prior jsonb := '[]';
  n integer := 0;
  k text;
  actual jsonb;
  cols constant text[] := array[
    'memo', 'note', 'category', 'spending_type', 'date', 'amount_cents', 'account_id', 'refund_of',
    'refund_kind', 'tags'
  ];
begin
  select * into entry from change_log where id = p_id for update;
  if not found then
    raise exception 'No logged change %', p_id;
  end if;
  if entry.status <> 'applied' then
    raise exception 'That change was never applied';
  end if;
  if entry.tool = 'edit_transactions' then
    if exists(
      select 1
      from jsonb_array_elements(entry.args -> 'changes') c
      where not c ? 'after' or not c ? 'before'
    ) then
      raise exception 'This edit was logged without applied values, so it cannot be reversed safely';
    end if;
    items := (
      select coalesce(
        jsonb_agg(
          jsonb_build_object('id', c ->> 'id', 'vals', c -> 'before', 'after', c -> 'after')
        ),
        '[]'
      )
      from jsonb_array_elements(entry.args -> 'changes') c
    );
  elsif entry.tool in ('undo_change', 'category_move') then
    items := entry.before;
  elsif entry.tool = 'bulk_transaction_action' and entry.args ->> 'action' = 'delete' then
    raise exception 'That change deleted rows; restore them from the Archive';
  else
    raise exception 'This write was logged but does not have safe undo support; edit the current transaction directly';
  end if;
  if jsonb_array_length(items) = 0 then
    raise exception 'Nothing recorded to undo';
  end if;
  perform id
    from transactions
    where id in (select (value ->> 'id')::uuid from jsonb_array_elements(items))
    order by id
    for update;
  if (
    select count(*)
    from transactions
    where id in (select (value ->> 'id')::uuid from jsonb_array_elements(items))
  ) <> jsonb_array_length(items) then
    raise exception 'A transaction no longer exists; restore it from the Archive';
  end if;
  for item in select value from jsonb_array_elements(items) loop
    vals := item -> 'vals';
    expected := item -> 'after';
    if expected is null then
      raise exception 'This write is missing applied values and cannot be reversed safely';
    end if;
    if vals = '{}' then
      continue;
    end if;
    if exists(
      select 1
      from jsonb_object_keys(vals) as j(key)
      where not (j.key = any(cols) or j.key = 'reimburses') or not (expected ? j.key)
    ) then
      raise exception 'The undo record is incomplete or contains an unsupported field';
    end if;
    select * into cur from transactions where id = (item ->> 'id')::uuid;
    cur_vals := to_jsonb(cur) || jsonb_build_object('reimburses', reimbursement_link_set(cur.id));
    if exists(
      select 1
      from jsonb_object_keys(vals) as j(key)
      where cur_vals -> j.key is distinct from expected -> j.key
    ) then
      raise exception 'Undo refused: transaction % has a later edit to a field this change touched',
        cur.id;
    end if;
    actual := (
      select coalesce(jsonb_object_agg(j.key, cur_vals -> j.key), '{}')
      from jsonb_object_keys(vals) as j(key)
    );
    update transactions
      set
        memo = case when vals ? 'memo' then vals ->> 'memo' else memo end,
        note = case when vals ? 'note' then vals ->> 'note' else note end,
        category = case when vals ? 'category' then vals ->> 'category' else category end,
        spending_type = case
          when vals ? 'spending_type' then vals ->> 'spending_type'
          else spending_type
        end,
        date = case when vals ? 'date' then (vals ->> 'date')::date else date end,
        amount_cents = case
          when vals ? 'amount_cents' then (vals ->> 'amount_cents')::bigint
          else amount_cents
        end,
        account_id = case
          when vals ? 'account_id' then (vals ->> 'account_id')::uuid
          else account_id
        end,
        refund_of = case
          when vals ? 'refund_of' then (vals ->> 'refund_of')::uuid
          else refund_of
        end,
        refund_kind = case
          when vals ? 'refund_kind' then vals ->> 'refund_kind'
          else refund_kind
        end,
        tags = case when vals ? 'tags' then (
          case
            when jsonb_typeof(vals -> 'tags') = 'array' then array(
              select jsonb_array_elements_text(vals -> 'tags')
            )
          end
        ) else tags end
      where id = cur.id;
    if vals ? 'reimburses' then
      delete from reimbursement_links where deposit_id = cur.id;
      insert into reimbursement_links (deposit_id, purchase_id, amount_cents)
        select cur.id, (e ->> 'purchase_id')::uuid, (e ->> 'amount_cents')::bigint
        from jsonb_array_elements(vals -> 'reimburses') e;
    end if;
    select * into cur from transactions where id = (item ->> 'id')::uuid;
    cur_vals := to_jsonb(cur) || jsonb_build_object('reimburses', reimbursement_link_set(cur.id));
    prior := prior || jsonb_build_object(
      'id', cur.id,
      'vals', actual,
      'after',
        (
          select coalesce(jsonb_object_agg(j.key, cur_vals -> j.key), '{}')
          from jsonb_object_keys(vals) as j(key)
        )
    );
    n := n + 1;
  end loop;
  if n = 0 then
    raise exception 'Nothing recorded to undo';
  end if;
  insert into change_log (tool, args, summary, status, applied_at, "before")
    values (
      'undo_change',
      jsonb_build_object('undid', p_id),
      format(
        'Undid %s (%s transaction(s))%s', entry.tool, n,
        case when entry.tool = 'category_move' then '; category splits keep the new name' else '' end
      ),
      'applied',
      now(),
      prior
    );
  return n;
end
$$;

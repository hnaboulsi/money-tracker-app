\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values
    ('a1000000-0000-4000-8000-000000000001', 'Payment card', 'credit'),
    ('a1000000-0000-4000-8000-000000000002', 'Funding bank', 'checking');
do $$
begin
  begin
    insert into card_statements (account_id, closes_on, due_on, balance_cents)
      values ('a1000000-0000-4000-8000-000000000001', current_date + 1, current_date + 30, 100);
    raise exception 'future statement allowed';
  exception
    when raise_exception then
      if sqlerrm = 'future statement allowed' then
        raise;
      end if;
  end;
end
$$;
insert into card_statements (id, account_id, closes_on, due_on, balance_cents, autopay)
  values (
    'a2000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', '2026-10-10',
    '2026-11-01', 10000, 'full'
  );
insert into card_payments (id, statement_id, amount_cents, scheduled_on, funding_account_id)
  values (
    'a3000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 10000,
    '2026-10-17', 'a1000000-0000-4000-8000-000000000002'
  );
do $$
begin
  assert(
    select paid_cents = 0 and planned_cents = 10000 and scheduled_cents = 0
    from card_statement_status
    where id = 'a2000000-0000-4000-8000-000000000001'
  ),
    'plan/autopay counted as paid';
  begin
    insert into card_payments (statement_id, amount_cents, scheduled_on)
      values ('a2000000-0000-4000-8000-000000000001', 100, '2026-10-17');
    raise exception 'duplicate plan allowed';
  exception
    when raise_exception then
      if sqlerrm = 'duplicate plan allowed' then
        raise;
      end if;
  end;
end
$$;
update card_payments set scheduled = true where id = 'a3000000-0000-4000-8000-000000000001';
do $$
begin
  assert(
    select paid_cents = 0 and scheduled_cents = 10000 and planned_cents = 0
    from card_statement_status
    where id = 'a2000000-0000-4000-8000-000000000001'
  ),
    'scheduled counted as paid';
end
$$;
insert into transactions (id, account_id, date, amount_cents, memo)
  values
    (
      'a4000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', '2026-10-18',
      10000, 'Card credit receipt'
    ),
    (
      'a4000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000002', '2026-10-17',
      -10000, 'Card payment'
    );
update transactions set pending = true where id = 'a4000000-0000-4000-8000-000000000001';
do $$
begin
  begin
    update card_payments
      set card_transaction_id = 'a4000000-0000-4000-8000-000000000001'
      where id = 'a3000000-0000-4000-8000-000000000001';
    raise exception 'pending payment allowed';
  exception
    when raise_exception then
      if sqlerrm = 'pending payment allowed' then
        raise;
      end if;
  end;
  assert(
    select paid_cents = 0
    from card_statement_status
    where id = 'a2000000-0000-4000-8000-000000000001'
  ),
    'failed payment changed accounting';
end
$$;
update transactions set pending = false where id = 'a4000000-0000-4000-8000-000000000001';
update transactions set date = current_date + 1 where id = 'a4000000-0000-4000-8000-000000000001';
do $$
begin
  begin
    update card_payments
      set card_transaction_id = 'a4000000-0000-4000-8000-000000000001'
      where id = 'a3000000-0000-4000-8000-000000000001';
    raise exception 'future receipt allowed';
  exception
    when raise_exception then
      if sqlerrm = 'future receipt allowed' then
        raise;
      end if;
  end;
end
$$;
update transactions set date = '2026-10-18' where id = 'a4000000-0000-4000-8000-000000000001';
update card_payments
  set scheduled = false, bank_transaction_id = 'a4000000-0000-4000-8000-000000000002'
  where id = 'a3000000-0000-4000-8000-000000000001';
do $$
begin
  assert(
    select paid_cents = 0 and scheduled_cents = 10000 and planned_cents = 0
    from card_statement_status
    where id = 'a2000000-0000-4000-8000-000000000001'
  ),
    'bank debit was treated as a new unscheduled plan';
end
$$;
update card_payments
  set
    card_transaction_id = 'a4000000-0000-4000-8000-000000000001',
    bank_transaction_id = 'a4000000-0000-4000-8000-000000000002'
  where id = 'a3000000-0000-4000-8000-000000000001';
do $$
begin
  assert(
    select paid_cents = 10000 and scheduled_cents = 0
    from card_statement_status
    where id = 'a2000000-0000-4000-8000-000000000001'
  ),
    'posted payment missing';
  assert not exists(
    select 1
    from spending_entries
    where id in ('a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002')
  ),
    'payment double-counted in spending';
  begin
    update transactions set amount_cents = 11000 where id = 'a4000000-0000-4000-8000-000000000001';
    raise exception 'linked edit allowed';
  exception
    when raise_exception then
      if sqlerrm = 'linked edit allowed' then
        raise;
      end if;
  end;
  begin
    update transactions
      set spending_type = 'expense'
      where id = 'a4000000-0000-4000-8000-000000000002';
    raise exception 'payment reclassified allowed';
  exception
    when raise_exception then
      if sqlerrm = 'payment reclassified allowed' then
        raise;
      end if;
  end;
end
$$;

-- Archive/restore reopens and recovers the same accounting, without sending/cancelling money.
delete from card_payments where id = 'a3000000-0000-4000-8000-000000000001';
do $$
begin
  assert(
    select paid_cents = 0
    from card_statement_status
    where id = 'a2000000-0000-4000-8000-000000000001'
  ),
    'deleted payment stayed paid';
end
$$;
select restore_archived(
  (select id from archive where row ->> 'id' = 'a3000000-0000-4000-8000-000000000001')
) \g /dev/null
-- Latest cycle only; do not sum carried balances across cycles.
insert into card_statements (account_id, closes_on, due_on, balance_cents)
  values ('a1000000-0000-4000-8000-000000000001', '2026-10-19', '2026-12-01', 4000);
do $$
declare
  d uuid;
  prior jsonb;
  args jsonb;
begin
  assert(
    select count(*) = 1
    from card_statement_status
    where account_id = 'a1000000-0000-4000-8000-000000000001' and latest
  ),
    'multiple current cycles';
  select to_jsonb(s)
  into prior
  from card_statements s
  where id = 'a2000000-0000-4000-8000-000000000001';
  args := prior || '{"balance_cents":10000,"memo":"MCP edit"}'::jsonb;
  insert into change_log (tool, args, summary, before)
    values ('save_card_statement', args, 'Statement edit', prior)
    returning id into d;
  update card_statements
    set memo = 'changed after preview'
    where id = 'a2000000-0000-4000-8000-000000000001';
  begin
    perform apply_payment_change(d);
    raise exception 'stale change allowed';
  exception
    when raise_exception then
      if sqlerrm = 'stale change allowed' then
        raise;
      end if;
  end;
  assert(select status = 'pending' from change_log where id = d), 'failed change consumed';
  update change_log
    set before = (
      select to_jsonb(s) from card_statements s where id = 'a2000000-0000-4000-8000-000000000001'
    )
    where id = d;
  perform apply_payment_change(d);
  assert(
    select memo = 'MCP edit' from card_statements where id = 'a2000000-0000-4000-8000-000000000001'
  ),
    'applied change missing';
  assert(select status = 'applied' from change_log where id = d),
    'change not applied atomically';
end
$$;

-- Evidence snapshots and payment application commit together through MCP.
insert into transactions (id, account_id, date, amount_cents, memo)
  values (
    'a4000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', '2026-10-20',
    5000, 'Second-cycle overpayment'
  );
do $$
declare
  d uuid;
  statement jsonb;
  receipt jsonb;
  result uuid;
begin
  select to_jsonb(s)
  into statement
  from card_statements s
  where s.account_id = 'a1000000-0000-4000-8000-000000000001' and s.closes_on = '2026-10-19';
  select to_jsonb(t)
  into receipt
  from transactions t
  where t.id = 'a4000000-0000-4000-8000-000000000003';
  insert into change_log (tool, args, summary)
    values (
      'save_card_payment',
      jsonb_build_object(
        'statement_id', statement ->> 'id', 'statement_before', statement, 'amount_cents', 5000,
        'scheduled_on', '2026-10-20', 'scheduled', true, 'card_transaction_id', receipt ->> 'id',
        'card_before', receipt, 'memo', 'Confirmed outside tracker'
      ),
      'Payment evidence'
    )
    returning id into d;
  update transactions
    set note = 'Changed evidence'
    where id = 'a4000000-0000-4000-8000-000000000003';
  begin
    perform apply_payment_change(d);
    raise exception 'stale evidence allowed';
  exception
    when raise_exception then
      if sqlerrm = 'stale evidence allowed' then
        raise;
      end if;
  end;
  assert(select status = 'pending' from change_log where id = d), 'evidence failure consumed change';
  update change_log
    set args = jsonb_set(
      args, '{card_before}',
      (select to_jsonb(t) from transactions t where id = 'a4000000-0000-4000-8000-000000000003')
    )
    where id = d;
  result := apply_payment_change(d);
  assert(
    select card_transaction_id = 'a4000000-0000-4000-8000-000000000003'
    from card_payments
    where id = result
  ),
    'payment change failed';
  assert(
    select paid_cents = 5000
    from card_statement_status
    where latest and account_id = 'a1000000-0000-4000-8000-000000000001'
  ),
    'MCP payment missing';
end
$$;

-- Normal manual-to-bank posting-date correction is allowed without losing evidence.
update transactions
  set
    source = 'simplefin',
    source_id = 'payment-bank-match',
    manual_date = date,
    date = '2026-10-21'
  where id = 'a4000000-0000-4000-8000-000000000003';
do $$
begin
  assert(
    select paid_cents = 5000
    from card_statement_status
    where latest and account_id = 'a1000000-0000-4000-8000-000000000001'
  ),
    'sync lost payment';
end
$$;

-- An existing plan can be corrected to the actual overpayment with both receipts in one save.
insert into accounts (id, name, kind)
  values ('b1000000-0000-4000-8000-000000000001', 'Overpayment card', 'credit');
insert into card_statements (id, account_id, closes_on, due_on, balance_cents)
  values (
    'b2000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', '2026-10-10',
    '2026-11-01', 10000
  );
insert into card_payments (id, statement_id, amount_cents, scheduled_on, funding_account_id)
  values (
    'b3000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 10000,
    '2026-10-20', 'a1000000-0000-4000-8000-000000000002'
  );
insert into transactions (id, account_id, date, amount_cents, memo)
  values
    (
      'b4000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', '2026-10-20',
      12000, 'Actual card payment'
    ),
    (
      'b4000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000002', '2026-10-20',
      -12000, 'Actual funding debit'
    );
update card_payments
  set
    amount_cents = 12000,
    card_transaction_id = 'b4000000-0000-4000-8000-000000000001',
    bank_transaction_id = 'b4000000-0000-4000-8000-000000000002'
  where id = 'b3000000-0000-4000-8000-000000000001';
do $$
begin
  assert(
    select paid_cents = 12000 and planned_cents = 0
    from card_statement_status
    where id = 'b2000000-0000-4000-8000-000000000001'
  ),
    'amount and receipts did not update together';
  assert(
    select count(*) = 2
    from transactions
    where id in ('b4000000-0000-4000-8000-000000000001', 'b4000000-0000-4000-8000-000000000002')
      and spending_type = 'transfer'
  ),
    'overpayment lost transfer classification';
  begin
    update card_payments set amount_cents = 12100 where id = 'b3000000-0000-4000-8000-000000000001';
    raise exception 'mismatched receipt allowed';
  exception
    when raise_exception then
      if sqlerrm = 'mismatched receipt allowed' then
        raise;
      end if;
  end;
  assert(
    select amount_cents = 12000 from card_payments where id = 'b3000000-0000-4000-8000-000000000001'
  ),
    'rejected mismatch changed payment';
end
$$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$
begin
  assert not exists(select 1 from card_statement_status), 'nonowner can read payment queue';
  assert not exists(select 1 from card_payments), 'nonowner sees payment records';
end
$$;
reset role;
do $$
begin
  assert not has_function_privilege('anon', 'apply_payment_change(uuid)', 'execute'),
    'anonymous confirmation';
  assert not has_function_privilege('mcp_reader', 'apply_payment_change(uuid)', 'execute'),
    'reader confirmation';
end
$$;
rollback;
\echo 'payment workflow tests passed'

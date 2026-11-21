-- Run by scripts/test-db.sh after the stub and migrations. Any failed assert aborts.
\set ON_ERROR_STOP on
insert into app_owner values ('00000000-0000-0000-0000-000000000001');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';

insert into accounts (id, name, kind)
  values ('10000000-0000-0000-0000-000000000001', 'Everyday Card', 'credit');
insert into transactions (id, account_id, date, amount_cents, memo)
  values
    (
      '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '2026-10-01',
      -6000, 'Outdoor Shop'
    ),
    (
      '20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '2026-10-03',
      6000, 'Card credit'
    ),
    (
      '20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '2026-10-09',
      4500, 'Resale'
    );

-- IOU balances: Maya +40, Theo +40, Maya -25
insert into people (id, name)
  values
    ('40000000-0000-0000-0000-000000000001', 'Maya'),
    ('40000000-0000-0000-0000-000000000002', 'Theo');
insert into ious (person_id, amount_cents, date)
  values
    ('40000000-0000-0000-0000-000000000001', 4000, '2026-10-01'),
    ('40000000-0000-0000-0000-000000000002', 4000, '2026-10-01'),
    ('40000000-0000-0000-0000-000000000001', -2500, '2026-10-02');
do $$
begin
  assert(select balance_cents from person_balances where name = 'Maya') = 1500,
    'Maya should be +15';
end
$$;

-- notes are searchable
update transactions set note = 'lunch with Maya' where memo = 'Resale';
do $$
begin
  assert(select count(*) from transactions where search ilike '%lunch with maya%') = 1,
    'note not in search';
end
$$;

-- holding gains
insert into holdings (account_id, symbol, shares, cost_basis_cents, market_value_cents)
  values ('10000000-0000-0000-0000-000000000001', 'VTI', 10, 200000, 250000);
do $$
begin
  assert(select gain_cents from holding_gains) = 50000
    and (select gain_pct from holding_gains) = 25.00, 'gain +500 / 25%';
end
$$;

-- deleted transactions are archived and restorable, including generated search
insert into transactions (account_id, date, amount_cents, memo, note)
  values ('10000000-0000-0000-0000-000000000001', '2026-10-10', -100, 'a', 'gone');
delete from transactions where memo = 'a';
do $$
begin
  assert(
    select count(*) from archive where table_name = 'transactions' and row ->> 'memo' = 'a'
  ) = 1,
    'txn archived';
end
$$;
select restore_archived(
  (select id from archive where table_name = 'transactions' and row ->> 'memo' = 'a')
) \g /dev/null
do $$
begin
  assert(select search from transactions where memo = 'a') = 'a gone ',
    'generated column recomputed';
end
$$;
delete from transactions where memo = 'a';

-- card payments become transfers on both sides; a same-amount purchase does not; reimbursements net their category
insert into accounts (id, name, kind)
  values ('10000000-0000-0000-0000-000000000009', 'Checking', 'checking');
insert into transactions (id, account_id, date, amount_cents, memo)
  values
    (
      '20000000-0000-0000-0000-000000000091', '10000000-0000-0000-0000-000000000009', '2026-10-02',
      -5000, 'AMEX EPAYMENT ACH PMT'
    ),
    (
      '20000000-0000-0000-0000-000000000092', '10000000-0000-0000-0000-000000000009', '2026-10-02',
      -5000, 'Trader Joes'
    );
insert into transactions (id, account_id, date, amount_cents, memo)
  values
    (
      '20000000-0000-0000-0000-000000000093', '10000000-0000-0000-0000-000000000001', '2026-10-03',
      5000, 'AUTOPAY PAYMENT - THANK YOU'
    ),
    (
      '20000000-0000-0000-0000-000000000094', '10000000-0000-0000-0000-000000000001', '2026-10-04',
      3100, 'Amazon Mktplace Pmts'
    );
do $$
begin
  assert(
    select spending_type from transactions where id = '20000000-0000-0000-0000-000000000093'
  ) = 'transfer',
    'card side not marked';
  assert(
    select spending_type from transactions where id = '20000000-0000-0000-0000-000000000091'
  ) = 'transfer',
    'bank side not marked';
  assert(
    select spending_type from transactions where id = '20000000-0000-0000-0000-000000000092'
  ) = 'auto',
    'same-amount purchase wrongly marked';
  assert(
    select spending_type from transactions where id = '20000000-0000-0000-0000-000000000094'
  ) = 'auto',
    'Amazon refund wrongly marked';
end
$$;

-- a payment to a card that isn't tracked: clear wording alone makes it a transfer; vague wording alone doesn't
insert into transactions (id, account_id, date, amount_cents, memo)
  values
    (
      '20000000-0000-0000-0000-000000000081', '10000000-0000-0000-0000-000000000009', '2026-10-07',
      -24000, 'CHASE CREDIT CRD EPAY XX1234'
    ),
    (
      '20000000-0000-0000-0000-000000000082', '10000000-0000-0000-0000-000000000009', '2026-10-07',
      -1234, 'Cardinal Coffee'
    ),
    (
      '20000000-0000-0000-0000-000000000083', '10000000-0000-0000-0000-000000000001', '2026-10-07',
      23000, 'CAPITAL ONE ONLINE PYMT'
    );
do $$
begin
  assert(
    select spending_type from transactions where id = '20000000-0000-0000-0000-000000000081'
  ) = 'transfer',
    'untracked card payment not marked';
  assert(
    select spending_type from transactions where id = '20000000-0000-0000-0000-000000000082'
  ) = 'auto',
    'coffee marked as a card payment';
  assert(
    select spending_type from transactions where id = '20000000-0000-0000-0000-000000000083'
  ) = 'transfer',
    'abbreviated card-side payment not marked';
end
$$;
delete from transactions where id::text like '20000000-0000-0000-0000-00000000008%';
insert into transactions (id, account_id, date, amount_cents, memo, category)
  values
    (
      '20000000-0000-0000-0000-000000000095', '10000000-0000-0000-0000-000000000009', '2026-10-05',
      -20000, 'Flight', 'Travel'
    ),
    (
      '20000000-0000-0000-0000-000000000096', '10000000-0000-0000-0000-000000000009', '2026-10-06',
      8000, 'Zelle from Maya', 'Travel'
    );
do $$
begin
  assert(select sum(spent_cents) from spending_entries where category = 'Travel') = 12000,
    'reimbursement should net Travel';
  assert not exists(
    select 1
    from spending_entries
    where id in ('20000000-0000-0000-0000-000000000091', '20000000-0000-0000-0000-000000000093')
  ),
    'payments counted as spending';
end
$$;

-- card credits link only to a same-merchant purchase of exactly their amount, marked as a refund; partial credits and other merchants stay unlinked
insert into transactions (id, account_id, date, amount_cents, memo, category)
  values
    (
      '20000000-0000-0000-0000-000000000097', '10000000-0000-0000-0000-000000000001', '2026-10-04',
      -10000, 'CORNER PIZZERIA', 'Food & Dining:Restaurants'
    ),
    (
      '20000000-0000-0000-0000-000000000098', '10000000-0000-0000-0000-000000000001', '2026-10-04',
      -10000, 'NORDSTROM #12', 'Shopping:Clothing'
    );
insert into transactions (id, account_id, date, amount_cents, memo)
  values
    (
      '20000000-0000-0000-0000-000000000099', '10000000-0000-0000-0000-000000000001', '2026-10-05',
      10000, 'CORNER PIZZERIA'
    ),
    (
      '20000000-0000-0000-0000-000000000090', '10000000-0000-0000-0000-000000000001', '2026-10-05',
      7500, 'NORDSTROM REFUND'
    );
do $$
begin
  assert(
    select refund_of from transactions where id = '20000000-0000-0000-0000-000000000099'
  ) = '20000000-0000-0000-0000-000000000097',
    'credit not linked to its purchase';
  assert(
    select refund_kind from transactions where id = '20000000-0000-0000-0000-000000000099'
  ) = 'refund',
    'autolinked credit not marked as a refund';
  assert(
    select refund_of from transactions where id = '20000000-0000-0000-0000-000000000090'
  ) is null,
    'partial credit guessed onto a bigger purchase';
  assert(
    select refund_of from transactions where id = '20000000-0000-0000-0000-000000000094'
  ) is null,
    'Amazon credit linked to an unrelated purchase';
  assert(
    select coalesce(sum(spent_cents), 0)
    from spending_entries
    where category = 'Food & Dining:Restaurants'
  ) = 0,
    'credited dinner still counted';
end
$$;
delete from transactions where id::text like '20000000-0000-0000-0000-00000000009%';
delete from accounts where id = '10000000-0000-0000-0000-000000000009';

-- a posted card payment links itself to the card's latest open statement
insert into card_statements (account_id, closes_on, due_on, balance_cents)
  values ('10000000-0000-0000-0000-000000000001', current_date - 10, current_date + 15, 4321);
insert into transactions (account_id, date, amount_cents, memo)
  values ('10000000-0000-0000-0000-000000000001', current_date - 2, 4321, 'Payment Thank You - Web');
do $$
begin
  assert(
    select paid_cents
    from card_statement_status
    where account_id = '10000000-0000-0000-0000-000000000001'
  ) = 4321,
    'payment not linked to statement';
end
$$;
delete from card_payments;
delete from card_statements;
delete from transactions where memo = 'Payment Thank You - Web';

-- paid before the statement was entered: adding the statement links it
insert into transactions (account_id, date, amount_cents, memo)
  values ('10000000-0000-0000-0000-000000000001', current_date - 2, 5000, 'Payment Thank You - Web');
insert into card_statements (account_id, closes_on, due_on, balance_cents)
  values ('10000000-0000-0000-0000-000000000001', current_date - 10, current_date + 15, 5000);
do $$
begin
  assert(
    select paid_cents
    from card_statement_status
    where account_id = '10000000-0000-0000-0000-000000000001'
  ) = 5000,
    'earlier payment not linked to new statement';
end
$$;
delete from card_payments;
delete from card_statements;
delete from transactions where memo = 'Payment Thank You - Web';

-- two open statements could both take a payment: it stays unlinked for the owner to place
insert into card_statements (account_id, closes_on, due_on, balance_cents)
  values
    ('10000000-0000-0000-0000-000000000001', current_date - 40, current_date - 15, 3000),
    ('10000000-0000-0000-0000-000000000001', current_date - 10, current_date + 15, 2000);
insert into transactions (account_id, date, amount_cents, memo)
  values ('10000000-0000-0000-0000-000000000001', current_date - 3, 1000, 'Payment Thank You - Web');
insert into transactions (account_id, date, amount_cents, memo)
  values ('10000000-0000-0000-0000-000000000001', current_date - 2, 2000, 'Payment Thank You - Web');
do $$
begin
  assert not exists(select 1 from card_payments),
    'payment linked although two open statements could take it';
end
$$;
delete from card_payments;
delete from card_statements;
delete from transactions where memo = 'Payment Thank You - Web';

-- link to purchase: a transfer-marked Zelle linked to a purchase counts against it; a linked card payment can't be relinked
insert into accounts (id, name, kind)
  values ('10000000-0000-0000-0000-000000000008', 'First Bank', 'checking');
insert into transactions (id, account_id, date, amount_cents, memo, category)
  values (
    '20000000-0000-0000-0000-000000000071', '10000000-0000-0000-0000-000000000001',
    current_date - 30, -180000, 'Laptop Store', 'Electronics'
  );
insert into transactions (id, account_id, date, amount_cents, memo, category, spending_type)
  values (
    '20000000-0000-0000-0000-000000000072', '10000000-0000-0000-0000-000000000008',
    current_date - 25, 60000, 'ZELLE FROM THEO', 'Transfer', 'transfer'
  );
update transactions
  set refund_of = '20000000-0000-0000-0000-000000000071', refund_kind = 'reimbursement'
  where id = '20000000-0000-0000-0000-000000000072';
do $$
begin
  assert(
    select spending_type from transactions where id = '20000000-0000-0000-0000-000000000072'
  ) = 'auto',
    'linked reimbursement still a transfer';
  assert(select sum(spent_cents) from spending_entries where category = 'Electronics') = 120000,
    'reimbursement did not net the purchase';
end
$$;
insert into card_statements (account_id, closes_on, due_on, balance_cents)
  values ('10000000-0000-0000-0000-000000000001', current_date - 10, current_date + 15, 5000);
insert into transactions (id, account_id, date, amount_cents, memo)
  values (
    '20000000-0000-0000-0000-000000000073', '10000000-0000-0000-0000-000000000001',
    current_date - 2, 5000, 'Payment Thank You - Web'
  );
do $$
begin
  begin
    update transactions
      set refund_of = '20000000-0000-0000-0000-000000000071'
      where id = '20000000-0000-0000-0000-000000000073';
    raise exception 'card payment relinked as a credit';
  exception
    when raise_exception then
      if sqlerrm = 'card payment relinked as a credit' then
        raise;
      end if;
  end;
end
$$;
delete from card_payments;
delete from card_statements;
delete from transactions where id::text like '20000000-0000-0000-0000-00000000007%';
delete from accounts where id = '10000000-0000-0000-0000-000000000008';

-- flights: owner-only, deletes archived
insert into flights (date, status, route, cash_cents, refunded_cents)
  values ('2025-03-10', 'cancelled', 'LHR-BOS', 20000, 15000);
delete from flights where route = 'LHR-BOS';
do $$
begin
  assert(select count(*) from archive where table_name = 'flights') = 1, 'flight not archived';
end
$$;

-- dedupe index
do $$
begin
  begin
    insert into transactions (account_id, date, amount_cents, memo, source, source_id)
      values
        ('10000000-0000-0000-0000-000000000001', '2026-10-01', -1, 'a', 'csv', 'fp:x'),
        ('10000000-0000-0000-0000-000000000001', '2026-10-01', -1, 'a', 'csv', 'fp:x');
    raise exception 'duplicate source_id was allowed';
  exception
    when unique_violation then
      null;
  end;
end
$$;

-- RLS: another user and anon see nothing and cannot write
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000099';
do $$
begin
  assert(select count(*) from transactions) = 0, 'stranger sees rows';
end
$$;
do $$
begin
  begin
    insert into people (name) values ('Mallory');
    raise exception 'stranger insert was allowed';
  exception
    when insufficient_privilege then
      null;
  end;
end
$$;
reset role;
set role anon;
do $$
begin
  begin
    perform 1 from transactions;
    raise exception 'anon can query transactions';
  exception
    when insufficient_privilege then
      null;
  end;
end
$$;
reset role;

-- mcp_reader: reads everything, writes nothing
set role mcp_reader;
set default_transaction_read_only = on;
do $$
begin
  assert(select count(*) from transactions) = 3, 'reader should see rows';
end
$$;
do $$
begin
  assert(select balance_cents from person_balances where name = 'Maya') = 1500, 'reader view';
end
$$;
reset role;
set role mcp_reader;
set default_transaction_read_only = off;

-- prove the grants alone also block writes
do $$
begin
  begin
    delete from transactions;
    raise exception 'reader delete was allowed';
  exception
    when insufficient_privilege then
      null;
  end;
end
$$;
reset role;
\echo 'schema tests passed'

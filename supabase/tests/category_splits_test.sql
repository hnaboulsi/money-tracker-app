\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  a uuid;
  p uuid;
  refund uuid;
  pay uuid;
  who uuid;
  standalone uuid;
  archived uuid;
  original jsonb;
  snapshot jsonb;
  result jsonb;
  allocations jsonb := '[{"category":"Food & Dining","amount_cents":2500,"description":"Groceries"},{"category":"Home Supplies","amount_cents":1000,"description":""},{"category":"Personal Care","amount_cents":500,"description":""}]';
begin
  insert into accounts (name, kind) values ('Split fixture', 'checking') returning id into a;
  insert into transactions (
    account_id, date, amount_cents, memo, category, note, tags, source, source_id
  )
    values (
      a, '2026-10-01', -4000, 'Walmart', 'Shopping', 'Keep me', array['flagged'], 'simplefin',
      'split-bank-identity'
    )
    returning id into p;
  original := (select to_jsonb(t) from transactions t where id = p);
  assert(select sum(spent_cents) = 4000 and count(*) = 1 from spending_entries where id = p),
    'unsplit changed';
  result := set_transaction_splits(p, allocations, '[]', -4000);
  assert(select to_jsonb(t) = original from transactions t where id = p),
    'split mutated original bank data';
  assert(select count(*) = 1 from transactions where id = p), 'fake transactions created';
  assert(
    select count(*) = 3 and sum(spent_cents) = 4000 and count(distinct entry_id) = 3
    from spending_entries
    where id = p
  ),
    'split double counted';
  assert(
    select spent_cents = 2500 and allocation_description = 'Groceries'
    from spending_entries
    where id = p and category = 'Food & Dining'
  );
  assert exists(select 1 from transactions_in_category('food & dining') where id = p);
  assert not exists(select 1 from transactions_in_category('Shopping') where id = p),
    'fallback category remained active';
  assert exists(select 1 from category_counts where category = 'Home Supplies' and n = 1);
  begin
    perform set_transaction_splits(
      p, '[{"category":"Food","amount_cents":3999},{"category":"Home","amount_cents":2}]',
      allocations, -4000
    );
    raise exception 'imbalanced accepted';
  exception
    when raise_exception then
      assert sqlerrm like 'Allocations must total exactly%';
  end;
  assert split_snapshot(p) = allocations, 'failed write did not roll back';
  begin
    perform set_transaction_splits(p, '[]', '[]', -4000);
    raise exception 'stale edit accepted';
  exception
    when raise_exception then
      assert sqlerrm like 'This transaction or its splits changed elsewhere%';
  end;
  begin
    perform set_transaction_splits(p, '[]', allocations, -4001);
    raise exception 'stale amount accepted';
  exception
    when raise_exception then
      assert sqlerrm like 'This transaction or its splits changed elsewhere%';
  end;
  begin
    update transactions set amount_cents = -5000 where id = p;
    raise exception 'amount changed';
  exception
    when raise_exception then
      assert sqlerrm like 'Remove the category split%';
  end;
  begin
    update transactions set spending_type = 'income' where id = p;
    raise exception 'income changed';
  exception
    when raise_exception then
      assert sqlerrm like 'Remove the category split%';
  end;
  begin
    perform set_transaction_splits(
      p, '[{"category":"Food","amount_cents":3999.5},{"category":"Home","amount_cents":0.5}]',
      allocations, -4000
    );
    raise exception 'fraction accepted';
  exception
    when raise_exception then
      assert sqlerrm like 'Allocation amounts must be positive integer cents%';
  end;
  perform set_transaction_splits(
    p, '[{"category":"Transfer","amount_cents":2500},{"category":"Food","amount_cents":1500}]',
    allocations, -4000
  );
  assert(select sum(spent_cents) = 1500 from spending_entries where id = p),
    'Transfer portion must not count as spending';
  perform set_transaction_splits(p, allocations, split_snapshot(p), -4000);

  -- Refunds use purchase categories and the established purchase/received-month setting.
  insert into transactions (account_id, date, amount_cents, memo, refund_of, refund_kind, source)
    values (a, '2026-11-01', 800, 'Walmart refund', p, 'refund', 'manual')
    returning id into refund;
  assert(
    select sum(spent_cents) = -800 and count(*) = 3 and min(date) = '2026-10-01'
    from spending_entries
    where id = refund
  );
  assert(
    select spent_cents = -500 from spending_entries where id = refund and category = 'Food & Dining'
  );
  assert exists(select 1 from transactions_in_category('Food & Dining') where id = refund);
  update app_settings set refunds_in_purchase_month = false;
  assert(select min(date) = '2026-11-01' from spending_entries where id = refund);
  update app_settings set refunds_in_purchase_month = true;

  -- An explicit refund allocation overrides inherited proportions, without changing money-back totals.
  perform set_transaction_splits(
    refund,
    '[{"category":"Food & Dining","amount_cents":700},{"category":"Home Supplies","amount_cents":100}]',
    '[]',
    800
  );
  assert(select count(*) = 2 and sum(spent_cents) = -800 from spending_entries where id = refund);
  assert(
    select spent_cents = -700 from spending_entries where id = refund and category = 'Food & Dining'
  );
  perform set_transaction_splits(refund, '[]', split_snapshot(refund), 800);

  -- Bank and cash repayments also inherit proportions and do not count the payment twice.
  insert into people (name) values ('Split person') returning id into who;
  insert into ious (person_id, transaction_id, amount_cents, date)
    values (who, p, 2000, '2026-10-01');
  insert into transactions (account_id, date, amount_cents, memo, source)
    values (a, '2026-11-02', 1000, 'Zelle', 'manual')
    returning id into pay;
  insert into ious (person_id, transaction_id, payment_id, amount_cents, date)
    values (who, p, pay, -1000, '2026-11-02');
  insert into ious (person_id, transaction_id, amount_cents, date, cash)
    values (who, p, -1000, '2026-11-02', true);
  assert(select sum(spent_cents) = 1200 from spending_entries where account_id = a),
    'repayment double counting';
  assert(
    select sum(spent_cents) = -1000 and count(*) = 3
    from spending_entries
    where id = pay and entry_kind = 'bank_repayment'
  );
  assert(
    select sum(spent_cents) = -1000 and count(*) = 3
    from spending_entries
    where id = p and entry_kind = 'cash_repayment'
  );
  begin
    perform set_transaction_splits(
      pay, '[{"category":"Food","amount_cents":500},{"category":"Home","amount_cents":500}]', '[]',
      1000
    );
    raise exception 'payment evidence split accepted';
  exception
    when raise_exception then
      assert sqlerrm like 'Only posted spending%';
  end;

  -- A one-cent credit always balances, including negative contributions.
  update transactions set amount_cents = 1 where id = refund;
  assert(select sum(spent_cents) = -1 from spending_entries where id = refund),
    'rounding lost a cent';
  assert(select count(*) = count(distinct entry_id) from spending_entries where account_id = a),
    'duplicate accounting keys';

  -- Edit allocations; removal restores the original single category and all original transaction fields.
  snapshot := split_snapshot(p);
  allocations := '[{"category":"Food & Dining:Groceries","amount_cents":3000,"description":"Items"},{"category":"Home Supplies","amount_cents":1000,"description":""}]';
  perform set_transaction_splits(p, allocations, snapshot, -4000);
  assert(
    select count(*) = 2 and sum(spent_cents) = 4000
    from spending_entries
    where id = p and entry_kind = 'transaction'
  );
  perform rename_category_tree('Food & Dining', 'Food_100%', false);
  assert exists(
    select 1
    from transaction_allocations
    where transaction_id = p and category = 'Food_100%:Groceries'
  );
  assert exists(select 1 from transactions_in_category('Food_100%') where id = p);
  perform set_transaction_splits(p, '[]', split_snapshot(p), -4000);
  assert(
    select count(*) = 1 and sum(spent_cents) = 4000
    from spending_entries
    where id = p and entry_kind = 'transaction'
  );
  assert(select to_jsonb(t) = original from transactions t where id = p),
    'removing split lost bank/category/history data';

  -- Splitting an Uncategorized purchase resolves only categorization; manual flags remain.
  insert into transactions (account_id, date, amount_cents, memo, tags, source)
    values (a, '2026-10-03', -3, 'Tiny', array['flagged'], 'manual')
    returning id into standalone;
  assert exists(select 1 from uncategorized_transactions where id = standalone);
  perform set_transaction_splits(
    standalone, '[{"category":"Food","amount_cents":1},{"category":"Home","amount_cents":2}]', '[]',
    -3
  );
  assert not exists(select 1 from uncategorized_transactions where id = standalone);
  assert(
    select category is null and tags = array['flagged'] from transactions where id = standalone
  );

  -- Direct table writes cannot evade final total checks.
  begin
    update transaction_allocations
      set amount_cents = 5
      where transaction_id = standalone and position = 0;
    set constraints allocation_total immediate;
    raise exception 'direct invalid write accepted';
  exception
    when raise_exception then
      assert sqlerrm like 'Allocations must total exactly%';
  end;
  set constraints allocation_total deferred;

  -- Complete transaction deletion/restoration carries its allocation set.
  delete from transactions where id = standalone;
  select id
  into archived
  from archive
  where table_name = 'transactions' and row ->> 'id' = standalone::text
  order by archived_at desc
  limit 1;
  assert not exists(select 1 from transaction_allocations where transaction_id = standalone);
  perform restore_archived(archived);
  assert(
    select count(*) = 2 and sum(amount_cents) = 3
    from transaction_allocations
    where transaction_id = standalone
  ),
    'archive lost splits';
  perform set_transaction_splits(standalone, '[]', split_snapshot(standalone), -3);
  assert exists(select 1 from uncategorized_transactions where id = standalone);

  -- Income, transfers, pending rows, payment categories cannot get allocations.
  for snapshot in
    select jsonb_build_object('kind', kind)
    from unnest(array['income', 'transfer', 'pending', 'payment']) kind
  loop
    insert into transactions (
      account_id, date, amount_cents, memo, source, spending_type, pending, category
    )
      values (
        a,
        '2026-10-01',
        -100,
        'Excluded',
        'manual',
        case
          when snapshot ->> 'kind' in ('income', 'transfer') then snapshot ->> 'kind'
          else 'auto'
        end,
        snapshot ->> 'kind' = 'pending',
        case when snapshot ->> 'kind' = 'payment' then 'Credit Card Payment' else 'Food' end
      )
      returning id into standalone;
    begin
      perform set_transaction_splits(
        standalone, '[{"category":"Food","amount_cents":50},{"category":"Home","amount_cents":50}]',
        '[]', -100
      );
      raise exception 'excluded split accepted';
    exception
      when raise_exception then
        assert sqlerrm like 'Only posted spending%';
    end;
  end loop;

  -- Standalone card credits still reduce spending when split, even with no fallback category.
  insert into transactions (account_id, date, amount_cents, memo, source)
    values (a, '2026-10-01', 100, 'Card credit', 'manual')
    returning id into standalone;
  perform set_transaction_splits(
    standalone, '[{"category":"Food","amount_cents":50},{"category":"Home","amount_cents":50}]',
    '[]', 100
  );
  assert(
    select count(*) = 2 and sum(spent_cents) = -100 from spending_entries where id = standalone
  );
  set constraints all immediate;
end
$$;

-- Non-owner authenticated callers cannot read or write allocations; the read-only MCP role can read.
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000099';
do $$
begin
  assert not exists(select 1 from transaction_allocations);
  begin
    insert into transaction_allocations (transaction_id, position, category, amount_cents)
      values ('a3000000-0000-4000-8000-000000000002', 0, 'Food', 1);
    raise exception 'nonowner write accepted';
  exception
    when insufficient_privilege then
      null;
  end;
end
$$;
reset role;
set role mcp_reader;
do $$
begin
  assert exists(select 1 from transaction_allocations);
end
$$;
rollback;
\echo 'category split tests passed'

begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  a uuid;
  b uuid;
  p uuid;
  credit uuid;
begin
  insert into accounts (name, kind)
    values ('Split cross-account purchase', 'credit')
    returning id into a;
  insert into accounts (name, kind)
    values ('Split cross-account reimbursement', 'checking')
    returning id into b;
  insert into transactions (account_id, date, amount_cents, memo, source)
    values (a, '2026-09-20', -10000, 'Shared shop', 'manual')
    returning id into p;
  perform set_transaction_splits(
    p, '[{"category":"Food","amount_cents":6000},{"category":"Home","amount_cents":4000}]', '[]',
    -10000
  );
  insert into transactions (account_id, date, amount_cents, memo, source, refund_of, refund_kind)
    values (b, '2026-10-02', 5000, 'Friend reimbursement', 'manual', p, 'reimbursement')
    returning id into credit;
  assert(select sum(spent_cents) = 10000 from spending_entries where account_id = a);
  assert(select sum(spent_cents) = -5000 from spending_entries where account_id = b);
  assert(
    select sum(spent_cents) = 5000
    from spending_entries
    where account_id in (a, b) and date >= '2026-09-01' and date < '2026-10-01'
  );
  assert(
    select sum(spent_cents) = 10000
    from spending_entries
    where account_id in (a, b) and spent_cents > 0
  ),
    'gross counted credits';
  assert(
    select sum(spent_cents) = 3000
    from spending_entries
    where account_id in (a, b) and category = 'Food'
  );
  update app_settings set refunds_in_purchase_month = false;
  assert(
    select sum(spent_cents) = 10000
    from spending_entries
    where account_id in (a, b) and date >= '2026-09-01' and date < '2026-10-01'
  );
  assert(
    select sum(spent_cents) = -5000
    from spending_entries
    where account_id in (a, b) and date >= '2026-10-01' and date < '2026-11-01'
  );
  assert exists(select 1 from transactions_in_category('Food') where id = credit);
  set constraints all immediate;
end
$$;
rollback;

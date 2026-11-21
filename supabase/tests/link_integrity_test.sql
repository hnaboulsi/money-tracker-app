\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  a uuid;
  p uuid;
  pay uuid;
  who uuid;
  debt uuid;
  r uuid;
  x bigint;
  original jsonb;
  card uuid;
  statement uuid;
  payment uuid;
begin
  insert into accounts (name, kind) values ('Linked checking', 'checking') returning id into a;
  insert into accounts (name, kind)
    values ('Pending card payment fixture', 'credit')
    returning id into card;
  insert into card_statements (account_id, closes_on, due_on, balance_cents)
    values (card, '2026-10-01', '2026-10-25', 20000)
    returning id into statement;
  insert into transactions (account_id, date, amount_cents, memo, source, pending)
    values (card, '2026-10-03', 20000, 'Payment Thank You', 'manual', true)
    returning id into payment;
  assert(
    select spending_type = 'transfer' and category = 'Transfer:Credit Card Payment'
    from transactions
    where id = payment
  ),
    'pending payment was not classified';
  assert not exists(select 1 from card_payments where card_transaction_id = payment),
    'pending payment was linked early';
  update transactions set pending = false where id = payment;
  assert(
    select count(*) = 1 and bool_and(statement_id = statement)
    from card_payments
    where card_transaction_id = payment
  ),
    'posted transition did not create one payment link';
  update transactions set pending = false where id = payment;
  assert(select count(*) = 1 from card_payments where card_transaction_id = payment),
    'stale reappearance duplicated a payment link';
  insert into transactions (account_id, date, amount_cents, memo, category, source, spending_type)
    values (a, '2026-10-01', 100000, 'Income', 'Personal Income', 'manual', 'income')
    returning id into r;
  update transactions set category = 'Shopping' where id = r;
  assert not exists(select 1 from spending_entries where id = r), 'explicit income counted';
  insert into transactions (account_id, date, amount_cents, memo, category, source)
    values (a, '2026-10-01', -10000, 'Purchase', 'Shopping', 'manual')
    returning id into p;
  insert into transactions (account_id, date, amount_cents, memo, source)
    values (a, '2026-10-02', 5000, 'Repayment', 'manual')
    returning id into pay;
  insert into people (name) values ('Linked person') returning id into who;
  insert into ious (person_id, transaction_id, amount_cents, date)
    values (who, p, 5000, '2026-10-01')
    returning id into debt;
  insert into ious (person_id, transaction_id, payment_id, amount_cents, date)
    values (who, p, pay, -2500, '2026-10-02');
  insert into ious (person_id, transaction_id, amount_cents, date, cash)
    values (who, p, -2500, '2026-10-02', true);
  assert(select sum(spent_cents) = 5000 from spending_entries where account_id = a),
    'repayments lost spending deduction';
  assert(select count(distinct entry_id) = 3 from spending_entries where account_id = a);
  assert exists(
    select 1
    from spending_entries
    where entry_kind = 'cash_repayment' and spent_cents = -2500 and id = p
  );
  begin
    update transactions set amount_cents = 1000 where id = pay;
    raise exception 'accepted bad payment';
  exception
    when raise_exception then
      assert sqlerrm like 'This transaction supports%';
  end;
  begin
    update transactions set spending_type = 'income' where id = pay;
    raise exception 'accepted income repayment';
  exception
    when raise_exception then
      assert sqlerrm like 'This transaction supports%';
  end;
  begin
    update transactions set pending = true where id = pay;
    raise exception 'accepted pending payment';
  exception
    when raise_exception then
      assert sqlerrm like 'This transaction supports%';
  end;
  update ious set amount_cents = 6000, memo = 'Corrected' where id = debt;
  assert(
    select transaction_id = p and person_id = who and amount_cents = 6000 from ious where id = debt
  ),
    'editing lost the debt link';
  update ious set amount_cents = -2000 where payment_id = pay and transaction_id = p;
  assert(
    select payment_id = pay and person_id = who and transaction_id = p and amount_cents = -2000
    from ious
    where payment_id = pay
  ),
    'editing lost the repayment link';
  assert(select sum(spent_cents) = 5500 from spending_entries where account_id = a),
    'editing repayment broke spending';
  begin
    update ious set amount_cents = 2000 where id = debt;
    raise exception 'accepted bad debt';
  exception
    when raise_exception then
      assert sqlerrm like 'Repayments exceed%';
  end;
  begin
    delete from ious where id = debt;
    raise exception 'deleted paid debt';
  exception
    when raise_exception then
      assert sqlerrm like 'Repayments exceed%';
  end;
  begin
    update transactions set amount_cents = -1000 where id = p;
    raise exception 'accepted small purchase';
  exception
    when raise_exception then
      assert sqlerrm like 'IOUs exceed%';
  end;
  insert into transactions (account_id, date, amount_cents, memo, category)
    values
      (a, '2026-10-01', -100, 'Exact', 'Literal_Food:Child'),
      (a, '2026-10-01', -100, 'Destination', 'Target:Child');
  insert into transactions (account_id, date, amount_cents, memo, category, source)
    values (a, '2026-10-01', -100, 'Wildcard', 'LiteralXFood:Other', 'manual');
  perform log_and_apply(
    'apply_tracker_change', 'rename_category', '{"from":"Literal_Food","to":"New","merge":false}',
    'Rename', null
  );
  assert exists(select 1 from transactions where category = 'New:Child');
  assert exists(
    select 1 from transactions where memo = 'Wildcard' and category = 'LiteralXFood:Other'
  );
  perform merge_categories_now(array['New'], 'Target');
  begin
    perform merge_categories_now(array['Target', 'Bad'], 'Bad:Child');
    raise exception 'partial merge';
  exception
    when raise_exception then
      assert sqlerrm like 'Cannot move%';
  end;
  assert exists(select 1 from transactions where category = 'Target:Child'),
    'merge rollback lost source';
  perform log_and_apply(
    'apply_tracker_change', 'rename_category', '{"from":"Target","to":"TARGET","merge":false}',
    'Case rename', null
  );
  assert exists(select 1 from transactions where category = 'TARGET:Child');
end
$$;
rollback;
\echo 'link integrity tests passed'

\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('da000000-0000-4000-8000-000000000001', 'Statement edit test', 'credit');
insert into card_statements (id, account_id, closes_on, due_on, balance_cents)
  values (
    'da000000-0000-4000-8000-000000000002', 'da000000-0000-4000-8000-000000000001', '2026-09-01',
    '2026-10-01', 10000
  );
insert into card_payments (id, statement_id, amount_cents, scheduled_on)
  values (
    'da000000-0000-4000-8000-000000000003', 'da000000-0000-4000-8000-000000000002', 8000,
    '2026-09-02'
  );
do $$
begin
  begin
    update card_statements
      set balance_cents = 7000
      where id = 'da000000-0000-4000-8000-000000000002';
    raise exception 'reduction accepted';
  exception
    when raise_exception then
      if sqlerrm = 'reduction accepted' then
        raise;
      end if;
  end;
  update card_statements set balance_cents = 9000 where id = 'da000000-0000-4000-8000-000000000002';
  begin
    update card_statements
      set closes_on = '2026-09-02'
      where id = 'da000000-0000-4000-8000-000000000002';
    raise exception 'closing edit accepted';
  exception
    when raise_exception then
      if sqlerrm = 'closing edit accepted' then
        raise;
      end if;
  end;
  assert(
    select balance_cents = 9000
    from card_statements
    where id = 'da000000-0000-4000-8000-000000000002'
  );
  assert(
    select amount_cents = 8000 from card_payments where id = 'da000000-0000-4000-8000-000000000003'
  );
end
$$;
insert into transactions (id, account_id, date, amount_cents, memo, spending_type)
  values (
    'da000000-0000-4000-8000-000000000004', 'da000000-0000-4000-8000-000000000001', '2026-09-03',
    8000, 'Payment', 'transfer'
  );
update card_payments
  set card_transaction_id = 'da000000-0000-4000-8000-000000000004'
  where id = 'da000000-0000-4000-8000-000000000003';
update card_statements set balance_cents = 7000 where id = 'da000000-0000-4000-8000-000000000002';
do $$
begin
  assert(
    select balance_cents = 7000 and paid_cents = 8000
    from card_statement_status
    where id = 'da000000-0000-4000-8000-000000000002'
  ),
    'real overpayment was lost';
  assert(
    select card_transaction_id = 'da000000-0000-4000-8000-000000000004'
    from card_payments
    where id = 'da000000-0000-4000-8000-000000000003'
  ),
    'payment link changed';
end
$$;
rollback;

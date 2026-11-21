\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';

-- save_account checks the preview before writing externally_paid, and still writes it once.
do $$
declare
  a uuid;
begin
  insert into accounts (name, kind) values ('Stale save fixture', 'credit') returning id into a;
  begin
    perform log_and_apply(
      'apply_record_change', 'save_account', jsonb_build_object('id', a, 'externally_paid', true),
      'Stale', jsonb_build_object('name', 'Old name')
    );
    raise exception 'stale save_account accepted';
  exception
    when others then
      if sqlerrm not like 'Record changed since it was read%' then
        raise;
      end if;
  end;
  assert(select not externally_paid from accounts where id = a), 'stale change changed the account';
  perform log_and_apply(
    'apply_record_change', 'save_account', jsonb_build_object('id', a, 'externally_paid', true),
    'Fresh', (select to_jsonb(t) from accounts t where id = a)
  );
  assert(select externally_paid from accounts where id = a),
    'valid change did not set externally_paid';
  assert(
    select array_length(regexp_split_to_array(prosrc, 'set externally_paid'), 1) = 2
    from pg_proc
    where proname = 'apply_record_change'
  ),
    'externally_paid is written before the preview check';
end
$$;

-- A bank repayment nets against the purchase's card, not the account the money landed in.
do $$
declare
  card uuid;
  bank uuid;
  p uuid;
  pay uuid;
  who uuid;
begin
  insert into accounts (name, kind) values ('Repay card fixture', 'credit') returning id into card;
  insert into accounts (name, kind)
    values ('Repay checking fixture', 'checking')
    returning id into bank;
  insert into people (name) values ('Repay fixture friend') returning id into who;
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (card, '2026-11-10', -10000, 'Dinner', 'Dining')
    returning id into p;
  insert into ious (person_id, transaction_id, date, amount_cents)
    values (who, p, '2026-11-10', 4000);
  insert into transactions (account_id, date, amount_cents, memo)
    values (bank, '2026-11-12', 4000, 'ZELLE FROM FRIEND')
    returning id into pay;
  insert into ious (person_id, transaction_id, payment_id, date, amount_cents)
    values (who, p, pay, '2026-11-12', -4000);
  assert(select sum(spent_cents) = 6000 from spending_entries where account_id = card),
    'card does not net the repayment';
  assert not exists(select 1 from spending_entries where account_id = bank),
    'repayment shows as negative spending on checking';
end
$$;

-- A posted card payment leaves a bank-paid plan of a different amount alone and links on its own.
do $$
declare
  card uuid;
  bank uuid;
  s uuid;
  debit uuid;
  plan uuid;
  credit uuid;
begin
  insert into accounts (name, kind)
    values ('Bank plan card fixture', 'credit')
    returning id into card;
  insert into accounts (name, kind)
    values ('Bank plan checking fixture', 'checking')
    returning id into bank;
  insert into card_statements (account_id, closes_on, due_on, balance_cents)
    values (card, '2026-11-01', '2026-11-25', 5000)
    returning id into s;
  insert into transactions (account_id, date, amount_cents, memo, category, spending_type)
    values (bank, '2026-11-05', -5000, 'CARD AUTOPAY', 'Credit Card Payment', 'transfer')
    returning id into debit;
  insert into card_payments (
    statement_id, amount_cents, scheduled_on, scheduled, funding_account_id, bank_transaction_id
  )
    values (s, 5000, '2026-11-05', true, bank, debit)
    returning id into plan;
  insert into transactions (account_id, date, amount_cents, memo, category, spending_type)
    values (card, '2026-11-07', 3000, 'Payment Thank You', 'Credit Card Payment', 'transfer')
    returning id into credit;
  assert(
    select amount_cents = 5000 and card_transaction_id is null and bank_transaction_id = debit
    from card_payments
    where id = plan
  ),
    'bank-paid plan was changed';
  assert exists(
    select 1
    from card_payments
    where card_transaction_id = credit and amount_cents = 3000 and id <> plan
  ),
    'posted payment was not linked';
end
$$;

-- refund_of links only money in to a purchase, also for direct table writes (the app's Link purchase).
do $$
declare
  a uuid;
  p uuid;
  inflow uuid;
  outflow uuid;
begin
  insert into accounts (name, kind) values ('Refund sign fixture', 'checking') returning id into a;
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (a, '2026-11-10', -2500, 'Store', 'Shopping')
    returning id into p;
  insert into transactions (account_id, date, amount_cents, memo)
    values (a, '2026-11-11', 2500, 'Store refund')
    returning id into inflow;
  insert into transactions (account_id, date, amount_cents, memo)
    values (a, '2026-11-11', -700, 'Other store')
    returning id into outflow;
  begin
    update transactions set refund_of = p, refund_kind = 'refund' where id = outflow;
    raise exception 'money out linked as a refund';
  exception
    when others then
      if sqlerrm not like '%only money that came in can pay back a purchase' then
        raise;
      end if;
  end;
  begin
    update transactions set refund_of = inflow, refund_kind = 'refund' where id = p;
    raise exception 'refund of money in accepted';
  exception
    when others then
      if sqlerrm not like '%only money that came in%'
        and sqlerrm <> 'refund_of must be a purchase (a negative transaction)' then
        raise;
      end if;
  end;
  begin
    insert into transactions (account_id, date, amount_cents, memo, refund_of, refund_kind)
      values (a, '2026-11-12', 300, 'Bad link', inflow, 'refund');
    raise exception 'refund of a non-purchase accepted';
  exception
    when others then
      if sqlerrm <> 'refund_of must be a purchase (a negative transaction)' then
        raise;
      end if;
  end;
  update transactions set refund_of = p, refund_kind = 'refund' where id = inflow;
  assert(select refund_of = p from transactions where id = inflow), 'valid refund link rejected';
end
$$;

-- Holdings never store negative shares, value or basis.
do $$
declare
  a uuid;
  col text;
begin
  insert into accounts (name, kind)
    values ('Holdings check fixture', 'investment')
    returning id into a;
  foreach col in array array['shares', 'market_value_cents', 'cost_basis_cents'] loop
    begin
      execute format(
        'insert into holdings(account_id,symbol,%I) values($1,''NEG'',-1)', col
      ) using a;
      raise exception 'negative % accepted', col;
    exception
      when check_violation then
        null;
    end;
  end loop;
  insert into holdings (account_id, symbol, shares, cost_basis_cents, market_value_cents)
    values (a, 'OK', 0, 0, 0);
end
$$;
rollback;
\echo 'write guard tests passed'

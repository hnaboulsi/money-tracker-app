\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  a uuid;
  ext uuid;
  p uuid;
  friend uuid;
  funder uuid;
  t uuid;
  w uuid;
  u uuid;
  settlement uuid;
begin
  insert into accounts (name, kind)
    values ('Personal spending test', 'checking')
    returning id into a;
  insert into accounts (name, kind, externally_paid)
    values ('External funding test', 'other', true)
    returning id into ext;
  insert into people (name) values ('Share test') returning id into friend;
  insert into people (name) values ('Funding test') returning id into funder;
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (a, '2026-09-11', 90000, 'Paycheck test', 'Personal Income:Paycheck')
    returning id into p;
  assert(select spending_type = 'income' from transactions where id = p),
    'Personal Income classification';
  assert not exists(select 1 from spending_entries where id = p), 'Income must not reduce spending';
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (ext, '2026-09-03', -50000, 'Hotel test', 'Travel:Hotel')
    returning id into t;
  insert into ious (person_id, transaction_id, amount_cents, date)
    values (friend, t, 25000, '2026-09-03'), (funder, t, -50000, '2026-09-03');
  assert(select sum(spent_cents) = 25000 from spending_entries where id = t),
    'External booking counts only own share';
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (a, '2026-09-12', 25000, 'Friend payment test', 'Travel:Hotel')
    returning id into p;
  insert into ious (person_id, transaction_id, payment_id, amount_cents, date)
    values (friend, t, p, -25000, '2026-09-12');
  assert(select sum(spent_cents) = 25000 from spending_entries where id = t or id = p),
    'Repayment must not subtract the external share twice';
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (ext, '2026-09-12', 50000, 'Cancelled hotel test', 'Travel:Hotel')
    returning id into p;
  update transactions set refund_of = t where id = p;
  assert(select sum(spent_cents) = 0 from spending_entries where id = t or id = p),
    'Refunded external bookings cannot produce negative own spend';
  insert into travel_credits (issuer, type, kind, amount_cents)
    values ('Wallet expense test', 'gift_card', 'return', 6000)
    returning id into w;
  perform log_and_apply(
    'apply_wallet_change',
    'record_credit_use',
    jsonb_build_object(
      'credit_id', w, 'amount_cents', 850, 'used_on', '2026-09-10',
      'expense_category', 'Food & Dining:Groceries'
    ),
    'Wallet expense test',
    null
  );
  select id into u from travel_credit_uses where credit_id = w;
  assert(select sum(spent_cents) = 850 from spending_entries where id = u),
    'Categorized wallet use counts once';
  assert(select remaining_cents = 5150 from travel_credit_status where id = w),
    'Wallet balance decreases';
  perform edit_record_now(
    'travel_credit_uses', u, jsonb_build_object('expense_category', 'Shopping'),
    jsonb_build_object('expense_category', 'Food & Dining:Groceries')
  );
  assert(select category = 'Shopping' from spending_entries where id = u),
    'MCP edit updates wallet spending';
  begin
    insert into travel_credit_uses (credit_id, amount_cents, expense_category)
      values (w, 100, 'Food');
    raise exception 'undated wallet expense accepted';
  exception
    when raise_exception then
      if sqlerrm = 'undated wallet expense accepted' then
        raise;
      end if;
  end;
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (a, '2026-09-10', -10000, 'Mixed payment test', 'Shopping')
    returning id into p;
  perform set_transaction_splits(
    p,
    '[{"category":"Transfer","amount_cents":3000},{"category":"Shopping:Clothing","amount_cents":6200},{"category":"Gifts & Donations:Gift","amount_cents":800}]'::jsonb,
    '[]'::jsonb,
    -10000
  );
  assert(select sum(spent_cents) = 7000 from spending_entries where id = p),
    'Gift-card acquisition excluded from split payment';
  insert into ious (person_id, transaction_id, amount_cents, date, is_settlement)
    values (funder, p, 10000, '2026-09-10', true)
    returning id into settlement;
  assert not exists(select 1 from iou_status where purchase_id = p),
    'An outgoing settlement is not a new purchase owed';
end
$$;
rollback;
\echo personal spending and wallet tests passed

begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  ext uuid;
  bank uuid;
  who uuid;
  purchase uuid;
  payment uuid;
  f uuid;
begin
  insert into accounts (name, kind, externally_paid)
    values ('Settlement external fixture', 'other', true)
    returning id into ext;
  insert into accounts (name, kind)
    values ('Settlement bank fixture', 'checking')
    returning id into bank;
  insert into people (name) values ('Settlement payee fixture') returning id into who;
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (ext, '2026-09-03', -12500, 'External hotel fixture', 'Travel:Hotel')
    returning id into purchase;
  insert into ious (person_id, transaction_id, date, amount_cents)
    values (who, purchase, '2026-09-03', -12500);
  insert into transactions (account_id, date, amount_cents, memo, spending_type)
    values (bank, '2026-09-12', -12500, 'Repaid hotel fixture', 'auto')
    returning id into payment;
  perform settle_person(who, '2026-09-12', payment, -12500);
  assert exists(
    select 1
    from ious
    where is_settlement
      and transaction_id = payment
      and settlement_for = purchase
      and amount_cents = 12500
  ),
    'Outgoing settlement must retain purchase and payment';
  assert(select balance_cents = 0 from person_balances where id = who),
    'Outgoing settlement balance';
  assert not exists(select 1 from iou_status where purchase_id = payment),
    'Outgoing settlement cannot become an IOU purchase';
  assert not exists(select 1 from spending_entries where id = payment),
    'Repayment must not count the externally funded hotel twice';
  assert not exists(select 1 from uncategorized_transactions where id = payment),
    'Evidenced outgoing settlement must not wait in Uncategorized';
  assert(
    select amount_cents = -12500 and spending_type = 'auto' from transactions where id = payment
  ),
    'Repayment policy must not rewrite bank evidence';
  insert into transactions (account_id, date, amount_cents, memo, category)
    values (ext, '2026-09-04', -1850, 'Work travel fixture', 'Travel:Rental Car & Taxi')
    returning id into purchase;
  insert into followups (purchase_id, expected_cents, due_on, refund_kind)
    values (purchase, 1850, '2026-09-11', 'reimbursement')
    returning id into f;
  insert into transactions (account_id, date, amount_cents, memo)
    values (bank, '2026-09-11', 88000, 'Whole paycheck fixture')
    returning id into payment;
  begin
    perform reconcile_followup(f, payment);
    raise exception 'Whole paycheck accepted as reimbursement';
  exception
    when raise_exception then
      if sqlerrm = 'Whole paycheck accepted as reimbursement' then
        raise;
      end if;
  end;
  insert into transactions (account_id, date, amount_cents, memo)
    values (bank, '2026-09-11', 1850, 'Reimbursement fixture')
    returning id into payment;
  perform reconcile_followup(f, payment);
  assert(
    select refund_kind = 'reimbursement' and refund_of = purchase
    from transactions
    where id = payment
  ),
    'Cross-account reimbursement preserves kind';
  assert(
    select received_cents = 1850 and refund_kind = 'reimbursement' from followup_status where id = f
  ),
    'Expected receipt status';
end
$$;
rollback;
\echo outgoing settlement and reimbursement tests passed

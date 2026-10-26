-- Money between people: IOUs, repayments, reimbursements and expected refunds.

create table people (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

create table ious (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references people,
  amount_cents bigint not null check (amount_cents <> 0),
  date date not null,
  memo text not null default '',
  transaction_id uuid references transactions,
  created_at timestamptz not null default now(),
  payment_id uuid references transactions,
  pledge boolean not null default false,
  cash boolean not null default false,
  is_settlement boolean not null default false,
  settlement_for uuid references transactions,
  constraint ious_cash_no_payment check (not (cash and payment_id is not null)),
  constraint ious_pledge_unpaid check (not (pledge and payment_id is not null)),
  constraint settlement_purchase_shape check (settlement_for is null or is_settlement),
  constraint settlement_shape check (
    not is_settlement
    or (
      amount_cents > 0
      and transaction_id is not null
      and payment_id is null
      and not cash
      and not pledge
    )
  )
);
create index ious_payment_id on ious (payment_id) where payment_id is not null;
create index ious_person_idx on ious (person_id);
create index ious_settlement_for_idx on ious (settlement_for) where settlement_for is not null;
create index ious_transaction_id on ious (transaction_id);
create unique index ious_one_owed_per_purchase on ious (transaction_id, person_id)
  where transaction_id is not null and amount_cents > 0 and payment_id is null and not pledge and not cash and not is_settlement;
comment on column ious.amount_cents is
  'Positive = that person owes the owner; negative = the owner owes them. Balance = sum.';
comment on column ious.payment_id is
  'Incoming transaction that repaid this purchase (row is negative). Set only on repayments.';
comment on column ious.pledge is
  'A promise or conditional gift: shown apart, never in the balance owed.';
comment on column ious.cash is
  'A repayment received outside synced bank accounts (cash, an unsynced transfer). Row is negative with transaction_id = the purchase.';

create table reimbursement_links (
  id uuid primary key default gen_random_uuid(),
  deposit_id uuid not null references transactions on delete restrict,
  purchase_id uuid not null references transactions on delete restrict,
  amount_cents bigint not null check (amount_cents > 0),
  unique (deposit_id, purchase_id)
);
create index reimbursement_links_purchase on reimbursement_links (purchase_id);

create table followups (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  purchase_id uuid not null references transactions,
  credit_id uuid references card_credits,
  expected_cents bigint not null check (expected_cents > 0),
  due_on date not null,
  memo text not null default '',
  closed boolean not null default false,
  refund_kind text not null default 'refund' check (refund_kind in ('refund', 'reimbursement')),
  unique nulls not distinct (purchase_id, credit_id)
);
comment on table followups is
  'Expected refund if credit_id is null, otherwise an expected card benefit. Nothing counts as received until a posted credit is linked; see followup_receipt_links.';

create function validate_iou() returns trigger
language plpgsql set search_path = public
as $$
declare
  p transactions;
  used bigint;
  owed bigint;
  repaid bigint;
begin
  if new.payment_id is null and not new.cash then
    return new;
  end if;
  if new.amount_cents >= 0 then
    raise exception 'A repayment lowers what they owe, so it must be negative';
  end if;
  if new.cash then
    if new.transaction_id is null then
      raise exception 'Say which purchase a cash repayment pays';
    end if;
  else
    select * into p from transactions where id = new.payment_id for update;
    if not found or p.amount_cents <= 0 or p.pending or p.stale then
      raise exception 'A repayment must be posted money that came in';
    end if;
    if p.refund_of is not null then
      raise exception 'That payment is linked to a purchase as a refund; unlink it first';
    end if;

    -- an IOU attached to the payment itself uses it up as well
    select coalesce(-sum(amount_cents), 0)
    into used
    from ious
    where (payment_id = p.id or transaction_id = p.id) and amount_cents < 0 and id <> new.id;
    if used - new.amount_cents > p.amount_cents then
      raise exception 'Repayments add up to more than the payment';
    end if;
  end if;
  if new.transaction_id is not null then
    perform 1 from transactions where id = new.transaction_id for update;
    select
      coalesce(
        sum(amount_cents) filter (where amount_cents > 0 and payment_id is null and not pledge), 0
      ),
      coalesce(
        -sum(amount_cents) filter (where (payment_id is not null or cash) and id <> new.id), 0
      )
    into owed, repaid
    from ious
    where transaction_id = new.transaction_id and person_id = new.person_id;
    if repaid - new.amount_cents > owed then
      raise exception 'That is more than they owe for this purchase';
    end if;
  end if;
  return new;
end
$$;

create trigger iou_check
  before insert or update on ious
  for each row execute function validate_iou();

create function guard_iou_evidence() returns trigger
language plpgsql set search_path = public
as $$
begin
  perform id
    from transactions
    where id in (new.transaction_id, new.payment_id, old.transaction_id, old.payment_id)
    order by id
    for update;
  if new.payment_id is not null
    and exists(
      select 1 from transactions where id = new.payment_id and spending_type = 'income'
    ) then
    raise exception 'Income cannot also repay IOUs; correct its classification first';
  end if;
  return coalesce(new, old);
end
$$;

create trigger a_iou_evidence
  before insert or update or delete on ious
  for each row execute function guard_iou_evidence();

create function guard_split_payment() returns trigger
language plpgsql set search_path = public
as $$
begin
  if exists(select 1 from transaction_allocations where transaction_id = new.payment_id) then
    raise exception 'Remove the payment category split before allocating IOU repayments';
  end if;
  return new;
end
$$;

create trigger b_split_payment
  before insert or update on ious
  for each row execute function guard_split_payment();

create function clear_settlement() returns trigger
language plpgsql set search_path = public
as $$
begin
  if tg_op <> 'INSERT' then
    update people set settled_at = null where id = old.person_id;
  end if;
  if tg_op <> 'DELETE' then
    update people set settled_at = null where id = new.person_id;
    return new;
  end if;
  return old;
end
$$;

create trigger iou_settlement
  before insert or update or delete on ious
  for each row execute function clear_settlement();

create function validate_outgoing_settlement() returns trigger
language plpgsql set search_path = public
as $$
declare
  pay transactions;
  used bigint;
begin
  if not new.is_settlement then
    return new;
  end if;
  select * into pay from transactions where id = new.transaction_id for update;
  if not found
    or pay.amount_cents >= 0
    or pay.pending
    or pay.stale
    or pay.spending_type = 'income' then
    raise exception 'Settlement needs posted outgoing money';
  end if;
  select coalesce(sum(amount_cents), 0)
  into used
  from ious
  where transaction_id = pay.id and is_settlement and id <> new.id;
  if used + new.amount_cents > -pay.amount_cents then
    raise exception 'Settlements exceed the payment';
  end if;
  return new;
end
$$;

create trigger outgoing_settlement_check
  before insert or update on ious
  for each row execute function validate_outgoing_settlement();

create function refuse_linked_deposit_repayment() returns trigger
language plpgsql set search_path = public
as $$
begin
  if new.payment_id is not null
    and exists(select 1 from reimbursement_links where deposit_id = new.payment_id) then
    raise exception 'That deposit pays back purchases through its reimbursements; clear them first';
  end if;
  return new;
end
$$;

create trigger reimbursement_deposit_not_repayment
  before insert or update of payment_id, transaction_id on ious
  for each row execute function refuse_linked_deposit_repayment();

create function refuse_refund_on_repayment() returns trigger
language plpgsql set search_path = public
as $$
begin
  if exists(select 1 from ious where payment_id = new.id) then
    raise exception 'This payment already repays IOUs; remove those first';
  end if;
  return new;
end
$$;

create trigger repayment_not_refund
  before update of refund_of on transactions
  for each row when (new.refund_of is not null) execute function refuse_refund_on_repayment();

create function check_purchase_debts(p_id uuid) returns void
language plpgsql set search_path = public
as $$
declare
  t transactions;
  total bigint;
begin
  select * into t from transactions where id = p_id for update;
  if not found then
    return;
  end if;
  if exists(
    select 1
    from ious
    where transaction_id = p_id
      and amount_cents > 0
      and not pledge
      and not is_settlement
      and payment_id is null
      and not cash
  ) then
    select coalesce(sum(amount_cents), 0)
    into total
    from ious
    where transaction_id = p_id
      and amount_cents > 0
      and not pledge
      and not is_settlement
      and payment_id is null
      and not cash;
    if t.amount_cents >= 0 or total > -t.amount_cents then
      raise exception 'IOUs exceed the purchase; correct the linked IOUs first';
    end if;
  end if;
  if exists(
    select 1
    from ious
    where transaction_id = p_id and not pledge
    group by person_id
    having coalesce(-sum(amount_cents) filter (where payment_id is not null or cash), 0) > coalesce(
      sum(amount_cents) filter (where amount_cents > 0 and payment_id is null and not cash), 0
    )
  ) then
    raise exception 'Repayments exceed the debt; remove or correct repayments first';
  end if;
end
$$;

create function recheck_iou_evidence() returns trigger
language plpgsql set search_path = public
as $$
begin
  perform check_purchase_debts(old.transaction_id);
  if new.transaction_id is distinct from old.transaction_id then
    perform check_purchase_debts(new.transaction_id);
  end if;
  return null;
end
$$;

create trigger z_iou_evidence
  after insert or update or delete on ious
  for each row execute function recheck_iou_evidence();

create function recheck_transaction_debts() returns trigger
language plpgsql set search_path = public
as $$
declare
  used bigint;
begin
  select coalesce(-sum(amount_cents), 0) into used from ious where payment_id = new.id;
  if used > 0
    and (
      new.amount_cents < used
        or new.pending
        or new.stale
        or new.refund_of is not null
        or new.spending_type = 'income'
    ) then
    raise exception 'This transaction supports repayments; remove or correct them first';
  end if;
  if exists(
    select 1
    from ious
    where transaction_id = new.id and is_settlement
    having sum(amount_cents) > -new.amount_cents
  )
    or (
      exists(select 1 from ious where transaction_id = new.id and is_settlement)
        and (new.amount_cents >= 0 or new.pending or new.stale or new.spending_type = 'income')
    ) then
    raise exception 'This payment supports outgoing settlements; correct those first';
  end if;
  perform check_purchase_debts(new.id);
  return null;
end
$$;

create trigger transaction_debt_evidence
  after update of amount_cents, pending, stale, refund_of, spending_type on transactions
  for each row execute function recheck_transaction_debts();

create function settle_person(
  person uuid,
  settlement_date date,
  repayment uuid default null,
  expected_balance bigint default null,
  purchases uuid[] default null,
  amount bigint default null,
  memo text default null,
  cash boolean default false
) returns uuid
language plpgsql set search_path = public
as $$
declare
  balance bigint;
  result uuid;
  p transactions;
  available bigint;
  r record;
  amt bigint;
  open_total bigint;
  left_cents bigint;
begin
  perform 1 from people where id = person for update;
  if not found then
    raise exception 'No person';
  end if;
  select coalesce(sum(amount_cents), 0)
  into balance
  from ious
  where person_id = person and not pledge;
  if expected_balance is not null and balance <> expected_balance then
    raise exception 'Balance changed since it was read';
  end if;
  if cash and repayment is not null then
    raise exception 'Choose cash or a bank payment, not both';
  end if;

  -- Chosen purchases or a partial amount: pay those by bank, cash or forgiveness, oldest first.
  -- The person is settled only if the balance reaches zero.
  if purchases is not null or amount is not null then
    select coalesce(sum(o.open_cents), 0)
    into open_total
    from (
      select sum(amount_cents) as open_cents
      from ious
      where person_id = person
        and transaction_id is not null
        and not pledge
        and (purchases is null or transaction_id = any(purchases))
      group by transaction_id
      having sum(amount_cents) > 0
        and sum(amount_cents) filter (where amount_cents > 0 and payment_id is null) > 0
    ) o;
    if open_total <= 0 then
      raise exception 'Nothing is owed on those purchases';
    end if;
    left_cents := coalesce(amount, open_total);
    if left_cents <= 0 or left_cents > open_total then
      raise exception 'Amount must be between 0.01 and %', open_total / 100.0;
    end if;
    if repayment is not null then
      select * into p from transactions where id = repayment for update;
      if not found or p.pending or p.stale or p.amount_cents <= 0 then
        raise exception 'The payment must be posted money coming in';
      end if;
      if p.refund_of is not null then
        raise exception 'That payment is linked to a purchase as a refund; unlink it first';
      end if;
      select p.amount_cents - coalesce(-sum(i.amount_cents), 0)
      into available
      from ious i
      where (i.payment_id = p.id or i.transaction_id = p.id) and i.amount_cents < 0;
      if available <= 0 then
        raise exception 'That payment is already fully used for repayments';
      end if;
      if left_cents > available then
        raise exception 'That payment has only % left', available / 100.0;
      end if;
    end if;
    for r in
      select transaction_id, sum(amount_cents) as open_cents
      from ious
      where person_id = person
        and transaction_id is not null
        and not pledge
        and (purchases is null or transaction_id = any(purchases))
      group by transaction_id
      having sum(amount_cents) > 0
        and sum(amount_cents) filter (where amount_cents > 0 and payment_id is null) > 0
      order by min(date), transaction_id
    loop
      exit when left_cents = 0;
      amt := least(r.open_cents, left_cents);
      insert into ious (person_id, amount_cents, date, memo, transaction_id, payment_id, cash)
        values (
          person,
          -amt,
          case when repayment is not null then p.date else settlement_date end,
          coalesce(
            nullif(trim(settle_person.memo), ''),
            case
              when repayment is not null then 'Paid back: ' || coalesce(
                (select t.memo from transactions t where t.id = r.transaction_id), ''
              )
              when cash then 'Paid back in cash'
              else 'Settled up'
            end
          ),
          r.transaction_id,
          case when repayment is not null then p.id end,
          cash and repayment is null
        )
        returning id
        into result;
      left_cents := left_cents - amt;
      balance := balance - amt;
    end loop;
    if balance = 0 then
      update people set settled_at = now() where id = person;
    end if;
    return result;
  end if;
  if repayment is not null and balance <> 0 then
    select * into p from transactions where id = repayment for update;
    if not found or p.pending or p.stale or sign(p.amount_cents) <> sign(balance) then
      raise exception 'The settling payment must be posted money moving the right way';
    end if;
    if p.refund_of is not null then
      raise exception 'That payment is linked to a purchase as a refund; unlink it first';
    end if;
  end if;
  if repayment is not null and balance > 0 then
    -- what is left of the payment after its other repayments
    select p.amount_cents - coalesce(-sum(amount_cents), 0)
    into available
    from ious
    where (payment_id = p.id or transaction_id = p.id) and amount_cents < 0;
    available := least(available, balance);
    if available <= 0 then
      raise exception 'That payment is already fully used for repayments';
    end if;

    -- open = everything on the purchase: owed, repaid (bank or cash) and earlier forgiveness
    for r in
      select transaction_id, sum(amount_cents) as open_cents
      from ious
      where person_id = person and transaction_id is not null and not pledge
      group by transaction_id
      having sum(amount_cents) > 0
        and sum(amount_cents) filter (where amount_cents > 0 and payment_id is null) > 0
      order by min(date), transaction_id
    loop
      exit when available = 0;
      amt := least(r.open_cents, available);
      insert into ious (person_id, amount_cents, date, memo, transaction_id, payment_id)
        values (
          person,
          -amt,
          p.date,
          coalesce(
            nullif(trim(settle_person.memo), ''),
            'Paid back: ' || coalesce(
              (select t.memo from transactions t where t.id = r.transaction_id), ''
            )
          ),
          r.transaction_id,
          p.id
        )
        returning id
        into result;
      available := available - amt;
      balance := balance - amt;
    end loop;

    -- IOUs with no purchase (cash lent) are repaid by the rest of the payment
    if available > 0 then
      insert into ious (person_id, amount_cents, date, memo, payment_id)
        values (
          person, -available, p.date, coalesce(nullif(trim(settle_person.memo), ''), 'Paid back'),
          p.id
        )
        returning id into result;
      balance := balance - available;
    end if;
  end if;
  if balance > 0 then
    for r in
      select transaction_id, sum(amount_cents) as open_cents
      from ious
      where person_id = person and transaction_id is not null and not pledge
      group by transaction_id
      having sum(amount_cents) > 0
        and sum(amount_cents) filter (where amount_cents > 0 and payment_id is null) > 0
      order by min(date), transaction_id
    loop
      exit when balance <= 0;
      amt := least(r.open_cents, balance);
      insert into ious (person_id, amount_cents, date, memo, transaction_id, cash)
        values (
          person,
          -amt,
          settlement_date,
          coalesce(
            nullif(trim(settle_person.memo), ''),
            case when cash then 'Paid back in cash' else 'Settled up' end
          ),
          r.transaction_id,
          cash
        )
        returning id into result;
      balance := balance - amt;
    end loop;
  end if;
  if balance < 0 and repayment is not null then
    select -p.amount_cents - coalesce(sum(amount_cents), 0)
    into available
    from ious
    where transaction_id = p.id and is_settlement;
    for r in
      select i.transaction_id, sum(i.amount_cents) open_cents
      from ious i
      join transactions t on t.id = i.transaction_id
      join accounts ac on ac.id = t.account_id
      where i.person_id = person and not i.pledge and not i.is_settlement and ac.externally_paid
      group by i.transaction_id
      having sum(i.amount_cents) < 0
      order by min(i.date), i.transaction_id
    loop
      exit when available <= 0 or balance >= 0;
      amt := least(-r.open_cents, available, -balance);
      insert into ious (
        person_id, amount_cents, date, memo, transaction_id, is_settlement, settlement_for
      )
        values (
          person, amt, p.date, 'Paid for externally funded purchase', p.id, true, r.transaction_id
        )
        returning id into result;
      available := available - amt;
      balance := balance + amt;
    end loop;
  end if;
  if balance <> 0 then
    -- Money the owner paid them stays one linked adjustment: repayment rows model incoming money only.
    insert into ious (person_id, amount_cents, date, memo, transaction_id, is_settlement)
      values (
        person,
        -balance,
        settlement_date,
        coalesce(
          nullif(trim(settle_person.memo), ''),
          case
            when cash and balance > 0 then 'Paid back in cash'
            when cash then 'Paid in cash'
            else 'Settled up'
          end
        ),
        case when balance < 0 then repayment end,
        balance < 0 and repayment is not null
      )
      returning id into result;
  end if;
  update people set settled_at = now() where id = person;
  return result;
end
$$;

create function reimbursement_link_set(p_id uuid) returns jsonb
language sql stable set search_path = public
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object('purchase_id', purchase_id, 'amount_cents', amount_cents)
        order by purchase_id
    ),
    '[]'
  )
  from reimbursement_links
  where deposit_id = p_id
$$;

create function check_reimbursement_links(p_id uuid) returns void
language plpgsql set search_path = public
as $$
declare
  dep transactions;
  pur transactions;
  back bigint;
  shares bigint;
  owner_owes boolean;
begin
  for dep in
    select t.*
    from transactions t
    where t.id in (
      select deposit_id from reimbursement_links where deposit_id = p_id or purchase_id = p_id
    )
  loop
    if dep.amount_cents <= 0
      or dep.pending
      or dep.stale
      or dep.spending_type <> 'income'
      or dep.refund_of is not null
      or exists(select 1 from ious where payment_id = dep.id)
      or exists(
        select 1
        from card_payments
        where card_transaction_id = dep.id or bank_transaction_id = dep.id
      )
      or exists(select 1 from credit_uses where transaction_id = dep.id) then
      raise exception 'Only a posted income deposit can pay back purchases this way';
    end if;
    if (
      select sum(amount_cents) from reimbursement_links where deposit_id = dep.id
    ) > dep.amount_cents then
      raise exception 'Reimbursements add up to more than the deposit';
    end if;
  end loop;
  for pur in
    select t.*
    from transactions t
    where t.id in (
      select purchase_id
      from reimbursement_links
      where purchase_id = p_id
      union
      select l.purchase_id
      from reimbursement_links l
      where l.deposit_id = p_id
    )
  loop
    if pur.amount_cents >= 0
      or pur.refund_of is not null
      or pur.spending_type in ('transfer', 'income') then
      raise exception '% is not a purchase, so a deposit can''t pay it back', pur.memo;
    end if;
    if pur.pending then
      raise exception '% has not posted yet; link it once it posts', pur.memo;
    end if;
    if pur.stale then
      raise exception '% is no longer reported by the bank, so it can''t be paid back', pur.memo;
    end if;
    if exists(select 1 from accounts a where a.id = pur.account_id and a.externally_paid) then
      raise exception 'Someone else paid for %, so it can''t be paid back to you', pur.memo;
    end if;
    if exists(
      select 1
      from reimbursement_links l
      join transactions d on d.id = l.deposit_id
      where l.purchase_id = pur.id and d.date < pur.date
    ) then
      raise exception '% is dated after the deposit, so that deposit can''t pay it back', pur.memo;
    end if;
    if exists(select 1 from ious where transaction_id = pur.id and is_settlement) then
      raise exception '% is a payment that settles up with someone, so it can''t also be paid back',
        pur.memo;
    end if;
    if not exists(select 1 from spending_entries s where s.id = pur.id and s.refund_of is null) then
      raise exception '% does not count as spending, so there is nothing to pay back', pur.memo;
    end if;

    -- repayments settle a share instead of adding to it, so they are left out
    select coalesce(sum(greatest(s.share, 0)), 0), coalesce(bool_or(s.share < 0), false)
    into shares, owner_owes
    from (
      select sum(amount_cents) as share
      from ious
      where transaction_id = pur.id and not pledge and payment_id is null and not cash
      group by person_id
    ) s;
    if owner_owes then
      raise exception 'You owe someone for %, so a deposit can''t pay it back; correct that IOU first',
        pur.memo;
    end if;
    back := (
      select sum(amount_cents) from reimbursement_links where purchase_id = pur.id
    ) + coalesce(
      (
        select sum(amount_cents)
        from transactions
        where refund_of = pur.id
          and amount_cents > 0
          and not stale
          and (shares > 0 or refund_kind is distinct from 'credit')
      ),
      0
    );
    if shares = 0 and back > -pur.amount_cents then
      raise exception 'That purchase would be paid back more than it cost';
    end if;
    if back + shares > -pur.amount_cents then
      raise exception '% cost $%, but $% money back plus $% owed or repaid by others is $%',
        pur.memo, to_char(-pur.amount_cents / 100.0, 'FM999999990.00'),
        to_char(back / 100.0, 'FM999999990.00'), to_char(shares / 100.0, 'FM999999990.00'),
        to_char((back + shares) / 100.0, 'FM999999990.00');
    end if;
  end loop;
end
$$;

create function reimbursement_links_changed() returns trigger
language plpgsql set search_path = public
as $$
begin
  if tg_op <> 'INSERT' then
    perform check_reimbursement_links(old.deposit_id);
    perform check_reimbursement_links(old.purchase_id);
  end if;
  if tg_op <> 'DELETE' then
    perform check_reimbursement_links(new.deposit_id);
  end if;
  return null;
end
$$;

create constraint trigger reimbursement_links_check
  after insert or update or delete on reimbursement_links
  deferrable initially deferred
  for each row execute function reimbursement_links_changed();

create function transaction_reimbursement_links_changed() returns trigger
language plpgsql set search_path = public
as $$
begin
  if exists(
    select 1 from reimbursement_links where deposit_id = new.id or purchase_id = new.id
  ) then
    perform check_reimbursement_links(new.id);
  end if;
  if new.refund_of is not null
    and exists(select 1 from reimbursement_links where purchase_id = new.refund_of) then
    perform check_reimbursement_links(new.refund_of);
  end if;
  return null;
end
$$;

create constraint trigger transaction_reimbursement_links_check
  after insert or update on transactions
  deferrable initially deferred
  for each row execute function transaction_reimbursement_links_changed();

create function iou_reimbursement_links_changed() returns trigger
language plpgsql set search_path = public
as $$
declare
  p uuid;
begin
  for p in
    select distinct purchase_id
    from reimbursement_links
    where purchase_id in (old.transaction_id, new.transaction_id)
  loop
    perform check_reimbursement_links(p);
  end loop;
  return null;
end
$$;

create constraint trigger reimbursement_iou_check
  after insert or update or delete on ious
  deferrable initially deferred
  for each row execute function iou_reimbursement_links_changed();

create function refuse_externally_paid_with_links() returns trigger
language plpgsql set search_path = public
as $$
begin
  if new.externally_paid
    and not old.externally_paid
    and exists(
      select 1
      from reimbursement_links l
      join transactions t on t.id = l.purchase_id
      where t.account_id = new.id
    ) then
    raise exception 'A purchase on this account is paid back through a reimbursement; clear it first';
  end if;
  return new;
end
$$;

create trigger externally_paid_not_reimbursed
  before update of externally_paid on accounts
  for each row execute function refuse_externally_paid_with_links();

create function validate_followup() returns trigger
language plpgsql set search_path = public
as $$
declare
  p transactions;
  card_account uuid;
begin
  select * into strict p from transactions where id = new.purchase_id;
  if p.amount_cents >= 0 or p.pending or p.stale then
    raise exception 'Choose a posted purchase';
  end if;
  if new.expected_cents > -p.amount_cents then
    raise exception 'Expected amount exceeds purchase';
  end if;
  if new.due_on < p.date then
    raise exception 'Due date is before purchase';
  end if;
  if new.credit_id is not null then
    select c.account_id
    into card_account
    from card_credits cr
    join cards c on c.id = cr.card_id
    where cr.id = new.credit_id and c.closed_on is null;
    if not found or card_account is null or card_account <> p.account_id then
      raise exception 'Benefit must belong to the purchase account on an open card';
    end if;
  end if;
  return new;
end
$$;

create trigger followup_check
  before insert or update of purchase_id, credit_id, expected_cents, due_on on followups
  for each row execute function validate_followup();

create function protect_receipt() returns trigger
language plpgsql set search_path = public
as $$
begin
  -- Bank matching changes the posting date; manual_date preserves the purchase period.
  if old.source = 'manual'
    and new.source = 'simplefin'
    and new.source_id is not null
    and old.manual_date is null
    and new.manual_date = old.date
    and (
      new.amount_cents, new.account_id, new.refund_of, new.pending, new.stale
    ) is not distinct from (old.amount_cents, old.account_id, old.refund_of, old.pending,
      old.stale) then
    return new;
  end if;
  if (
    new.amount_cents, new.account_id, new.date, new.refund_of, new.refund_kind, new.pending,
    new.stale
  ) is distinct from (old.amount_cents, old.account_id, old.date, old.refund_of, old.refund_kind,
    old.pending, old.stale)
    and exists(
      select 1
      from followup_receipt_links
      where transaction_id = old.id and credit_use_id is not null
    ) then
    raise exception 'Undo receipt reconciliation before changing its accounting fields';
  end if;
  if (
    new.amount_cents, new.account_id, new.date, new.pending, new.stale
  ) is distinct from (old.amount_cents, old.account_id, old.date, old.pending, old.stale)
    and exists(
      select 1
      from followups f
      where f.purchase_id = old.id
        and (
          not f.closed or exists(select 1 from followup_receipt_links r where r.followup_id = f.id)
        )
    ) then
    raise exception 'Close follow-up and undo its receipts before changing purchase accounting fields';
  end if;
  return new;
end
$$;

create trigger receipt_guard
  before update on transactions
  for each row execute function protect_receipt();

create function reconcile_followup(followup uuid, receipt uuid) returns uuid
language plpgsql set search_path = public
as $$
declare
  f followups;
  p transactions;
  r transactions;
begin
  select * into strict f from followups where id = followup for update;
  if f.closed then
    raise exception 'Follow-up is closed';
  end if;
  select * into strict p from transactions where id = f.purchase_id for update;
  select * into strict r from transactions where id = receipt for update;
  if r.amount_cents <= 0
    or r.pending
    or r.stale
    or (f.refund_kind <> 'reimbursement' and r.account_id <> p.account_id)
    or r.date < p.date then
    raise exception 'Receipt must be a posted credit on the same account, dated on or after purchase';
  end if;
  if r.refund_of is not null and r.refund_of <> p.id then
    raise exception 'Receipt already linked to another purchase';
  end if;
  if exists(select 1 from followup_receipt_links where transaction_id = receipt)
    or exists(select 1 from credit_uses where transaction_id = receipt) then
    raise exception 'Receipt already reconciled or logged as a benefit use';
  end if;
  if exists(
    select 1 from card_payments where card_transaction_id = receipt or bank_transaction_id = receipt
  ) then
    raise exception 'Card payment cannot also be a benefit or refund receipt';
  end if;
  if f.refund_kind = 'reimbursement'
    and r.amount_cents > f.expected_cents - (
      select received_cents from followup_status where id = followup
    ) then
    raise exception 'This exceeds the reimbursement; separate it from wages first';
  end if;
  update transactions
    set
      refund_of = p.id,
      refund_kind = case when f.credit_id is not null then 'credit' else f.refund_kind end
    where id = receipt;
  if f.credit_id is not null then
    insert into credit_uses (credit_id, date, amount_cents, transaction_id)
      values (f.credit_id, coalesce(p.manual_date, p.date), r.amount_cents, receipt);
  end if;
  return receipt;
end
$$;

create function unlink_followup_receipt(followup uuid, receipt uuid) returns void
language plpgsql set search_path = public
as $$
declare
  f followups;
begin
  select * into strict f from followups where id = followup for update;
  perform 1 from transactions where id = f.purchase_id for update;
  perform 1 from transactions where id = receipt for update;
  if exists(
    select 1 from reimbursement_links where deposit_id = receipt and purchase_id = f.purchase_id
  ) then
    raise exception 'This deposit pays back purchases through its reimbursements; change them with edit_transactions';
  end if;
  if not exists(
    select 1 from followup_receipt_links where followup_id = followup and transaction_id = receipt
  ) then
    raise exception 'This receipt is no longer linked to that follow-up';
  end if;
  delete
    from credit_uses
    where id in (
      select credit_use_id
      from followup_receipt_links
      where followup_id = followup and transaction_id = receipt
    );
  update transactions
    set refund_of = null, refund_kind = null
    where id = receipt and refund_of = f.purchase_id;
end
$$;

create view person_balances with (security_invoker = true) as
select
  p.id,
  p.name,
  coalesce(sum(i.amount_cents) filter (where not i.pledge), 0)::bigint as balance_cents,
  p.settled_at,
  coalesce(sum(i.amount_cents) filter (where i.pledge), 0)::bigint as pledged_cents
from people p
left join ious i on i.person_id = p.id
group by p.id
having count(i.id) > 0 or p.settled_at is not null;
comment on view person_balances is 'Per-person IOU balance; positive = they owe the owner.';

create view iou_status with (security_invoker = true) as
select
  person_id,
  person,
  purchase_id,
  owed::bigint as owed_cents,
  repaid::bigint as repaid_cents,
  case
    when repaid >= owed or open <= 0 or person_balance <= 0 then 'paid'
    when repaid > 0 then 'partial'
    else 'unpaid'
  end as status
from (
  select
    i.person_id,
    pe.name as person,
    i.transaction_id as purchase_id,
    sum(i.amount_cents) filter (where i.amount_cents > 0 and i.payment_id is null) as owed,
    coalesce(-sum(i.amount_cents) filter (where i.payment_id is not null or i.cash), 0) as repaid,
    sum(i.amount_cents) as open,
    (
      select coalesce(sum(x.amount_cents), 0)
      from ious x
      where x.person_id = i.person_id and not x.pledge
    ) as person_balance
  from ious i
  join people pe on pe.id = i.person_id
  where i.transaction_id is not null and not i.pledge and not i.is_settlement
  group by i.person_id, pe.name, i.transaction_id
) s
where owed > 0;
comment on view iou_status is
  'Per person and purchase: owed_cents, repaid_cents (from repayments), status unpaid/partial/paid. Pledges excluded.';

-- Benefit receipts, linked refunds and reimbursement deposits that answer a follow-up.
create view followup_receipt_links with (security_invoker = true) as
select
  f.id as followup_id,
  t.id as transaction_id,
  u.id as credit_use_id,
  case when f.credit_id is null then t.amount_cents else u.amount_cents end as amount_cents
from followups f
join transactions t on t.refund_of = f.purchase_id
left join credit_uses u on u.transaction_id = t.id
where t.amount_cents > 0
  and not t.pending
  and not t.stale
  and (
    (f.credit_id is null and u.id is null and coalesce(t.refund_kind, 'refund') = f.refund_kind)
    or (f.credit_id is not null and u.credit_id = f.credit_id)
  )
union all
select f.id, l.deposit_id, null::uuid, l.amount_cents
from followups f
join reimbursement_links l on l.purchase_id = f.purchase_id
join transactions d on d.id = l.deposit_id
where f.credit_id is null
  and f.refund_kind = 'reimbursement'
  and d.amount_cents > 0
  and not d.pending
  and not d.stale;

create view followup_status with (security_invoker = true) as
select
  f.id,
  f.created_at,
  f.purchase_id,
  f.credit_id,
  f.expected_cents,
  f.due_on,
  f.memo,
  f.closed,
  p.display_name as purchase_memo,
  p.account_id as purchase_account_id,
  p.date as purchase_date,
  coalesce(r.received_cents, 0)::bigint as received_cents,
  f.refund_kind
from followups f
join transactions p on p.id = f.purchase_id
left join lateral (
  select sum(amount_cents) as received_cents
  from followup_receipt_links
  where followup_id = f.id
) r on true;

-- Deleted rows go to the archive.
create trigger archive_deleted before delete on people
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on ious
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on followups
  for each row execute function archive_deleted();

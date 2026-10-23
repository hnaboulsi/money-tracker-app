-- Credit cards: statements, payments, recurring benefits, inquiries and points balances.

create table cards (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  account_id uuid references accounts,
  annual_fee_cents bigint,
  fee_date date,
  open_date date,
  closed_on date,
  created_at timestamptz not null default now(),
  memo text not null default '',
  bonus_points integer check (bonus_points >= 0),
  bonus_program text not null default '',
  bonus_on date,
  bonus_min_spend_cents bigint check (bonus_min_spend_cents >= 0),
  bonus_deadline date,
  color text not null default '#8E8E93' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  constraint nonnegative_card_fee check (annual_fee_cents >= 0)
);
comment on column cards.memo is
  'Free-form card history, such as product changes. Past fees are not automatically the current fee.';

create table card_credits (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references cards on delete cascade,
  name text not null,
  amount_cents bigint not null check (amount_cents > 0),
  period text not null check (period in ('monthly', 'quarterly', 'semiannual', 'annual')),
  resets text not null default 'calendar' check (resets in ('calendar', 'anniversary')),
  created_at timestamptz not null default now(),
  memo text not null default ''
);
comment on column card_credits.resets is
  'calendar = periods start Jan 1; anniversary = periods start on cards.open_date.';

create table credit_uses (
  id uuid primary key default gen_random_uuid(),
  credit_id uuid not null references card_credits on delete cascade,
  date date not null,
  amount_cents bigint not null check (amount_cents > 0),
  transaction_id uuid references transactions,
  created_at timestamptz not null default now()
);

create table card_statements (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  account_id uuid not null references accounts,
  closes_on date not null,
  due_on date not null,
  balance_cents bigint not null check (balance_cents >= 0),
  autopay text not null default 'unknown' check (autopay in ('unknown', 'off', 'full')),
  memo text not null default '',
  unique (account_id, closes_on),
  check (due_on > closes_on)
);
comment on table card_statements is
  'Statement balance and due date as entered by the owner, never inferred from the current balance. Only the latest cycle per account belongs in the payment queue; an older balance can carry into a later statement.';

create table card_payments (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  statement_id uuid not null references card_statements,
  amount_cents bigint not null check (amount_cents > 0),
  scheduled_on date not null,
  scheduled boolean not null default false,
  funding_account_id uuid references accounts,
  card_transaction_id uuid unique references transactions,
  bank_transaction_id uuid unique references transactions,
  memo text not null default ''
);
create index card_payments_statement on card_payments (statement_id);
comment on column card_payments.scheduled is
  'The owner has scheduled it with the issuer or bank. This app never sends money, and a plan is not a posted payment.';

create table inquiries (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  bureau text not null check (bureau in ('experian', 'equifax', 'transunion')),
  card_id uuid references cards,
  card_name text,
  memo text not null default '',
  created_at timestamptz not null default now()
);

create table points_programs (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  balance bigint not null default 0,
  balance_updated_at timestamptz not null default now(),
  expires_on date,
  memo text not null default '',
  created_at timestamptz not null default now(),
  constraint points_balance_not_negative check (balance >= 0)
);
comment on column points_programs.balance is 'Current issuer points balance.';

create function benefit_period_start(day date, period text, resets text, opened date) returns date
language plpgsql immutable set search_path = public
as $$
declare
  months integer := case period
    when 'monthly' then 1
    when 'quarterly' then 3
    when 'semiannual' then 6
    when 'annual' then 12
  end;
  anchor date := case
    when resets = 'anniversary' then coalesce(opened, date '2000-01-01')
    else date '2000-01-01'
  end;
  first_day date;
  boundary date;
begin
  if months is null then
    raise exception 'Unknown benefit period';
  end if;
  first_day := date_trunc('month', day)::date - make_interval(
    months => mod(
      extract(month from day)::integer - extract(month from anchor)::integer + 12, months
    )
  );
  boundary := first_day + least(
    extract(day from anchor)::integer,
    extract(day from first_day + interval '1 month - 1 day')::integer
  ) - 1;
  if boundary > day then
    first_day := first_day - make_interval(months => months);
    boundary := first_day + least(
      extract(day from anchor)::integer,
      extract(day from first_day + interval '1 month - 1 day')::integer
    ) - 1;
  end if;
  return boundary;
end
$$;

create function assert_benefit_balance(cid uuid) returns void
language plpgsql set search_path = public
as $$
declare
  b card_credits;
  opened date;
begin
  select * into b from card_credits where id = cid;
  if not found then
    return;
  end if;
  select open_date into opened from cards where id = b.card_id;
  if exists(
    select 1
    from credit_uses
    where credit_id = cid
    group by benefit_period_start(date, b.period, b.resets, opened)
    having sum(amount_cents) > b.amount_cents
  ) then
    raise exception 'That uses more of the benefit than it holds in that period';
  end if;
end
$$;

create function lock_card_benefits() returns trigger
language plpgsql set search_path = public
as $$
begin
  perform id from card_credits where card_id = new.id order by id for no key update;
  return new;
end
$$;

create trigger lock_card_benefits
  before update of open_date on cards
  for each row execute function lock_card_benefits();

create function check_card_benefits() returns trigger
language plpgsql set search_path = public
as $$
declare
  cid uuid;
begin
  for cid in select id from card_credits where card_id = new.id loop
    perform assert_benefit_balance(cid);
  end loop;
  return null;
end
$$;

create constraint trigger card_benefit_balance
  after update of open_date on cards
  deferrable initially deferred
  for each row execute function check_card_benefits();

create function check_benefit_balance() returns trigger
language plpgsql set search_path = public
as $$
begin
  perform assert_benefit_balance(
    case
      when tg_table_name = 'card_credits' then new.id
      else (to_jsonb(new) ->> 'credit_id')::uuid
    end
  );
  return null;
end
$$;

create constraint trigger benefit_balance
  after update of amount_cents, period, resets, card_id on card_credits
  deferrable initially deferred
  for each row execute function check_benefit_balance();

create constraint trigger benefit_balance
  after insert or update on credit_uses
  deferrable initially deferred
  for each row execute function check_benefit_balance();

create function protect_reconciled_benefit_use() returns trigger
language plpgsql set search_path = public
as $$
begin
  if (
    new.credit_id, new.amount_cents, new.date, new.transaction_id
  ) is distinct from (old.credit_id, old.amount_cents, old.date, old.transaction_id)
    and exists(select 1 from followup_receipt_links where credit_use_id = old.id) then
    raise exception 'Undo the receipt link before changing this benefit use';
  end if;
  return new;
end
$$;

create trigger protect_reconciled_benefit_use
  before update on credit_uses
  for each row execute function protect_reconciled_benefit_use();

create function reject_payment_as_benefit() returns trigger
language plpgsql set search_path = public
as $$
begin
  if exists(
    select 1
    from card_payments
    where card_transaction_id = new.transaction_id or bank_transaction_id = new.transaction_id
  ) then
    raise exception 'Card payment cannot also be a benefit or refund receipt';
  end if;
  return new;
end
$$;

create trigger payment_not_benefit
  before insert or update on credit_uses
  for each row execute function reject_payment_as_benefit();

create function validate_card_statement() returns trigger
language plpgsql set search_path = public
as $$
begin
  if new.closes_on > (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'Use a statement that has already closed';
  end if;
  if not exists(select 1 from accounts where id = new.account_id and kind = 'credit') then
    raise exception 'Choose a credit-card account';
  end if;
  if tg_op = 'UPDATE'
    and (new.account_id, new.closes_on) is distinct from (old.account_id, old.closes_on)
    and exists(select 1 from card_payments where statement_id = old.id) then
    raise exception 'Remove payment records before changing statement account or closing date';
  end if;
  if tg_op = 'UPDATE'
    and new.balance_cents < old.balance_cents
    and exists(
      select 1
      from card_payments
      where statement_id = old.id and card_transaction_id is null and bank_transaction_id is null
    )
    and (
      select coalesce(sum(amount_cents), 0) from card_payments where statement_id = old.id
    ) > new.balance_cents then
    raise exception 'Payment plans exceed the corrected statement balance; adjust the plans first';
  end if;
  return new;
end
$$;

create trigger statement_check
  before insert or update on card_statements
  for each row execute function validate_card_statement();

create function validate_card_payment() returns trigger
language plpgsql set search_path = public
as $$
declare
  s card_statements;
  t transactions;
  total bigint;
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if tg_op = 'UPDATE' and new.statement_id <> old.statement_id then
    raise exception 'Cannot move a payment between statements';
  end if;
  select * into strict s from card_statements where id = new.statement_id for update;
  if new.scheduled_on <= s.closes_on then
    raise exception 'Payment date must be after statement closes';
  end if;
  if new.funding_account_id is not null
    and not exists(
      select 1
      from accounts
      where id = new.funding_account_id and kind in ('checking', 'savings', 'cash')
    ) then
    raise exception 'Choose a checking, savings or cash funding account';
  end if;
  select coalesce(sum(amount_cents), 0)
  into total
  from card_payments
  where statement_id = s.id and id <> new.id;
  if new.card_transaction_id is null
    and new.bank_transaction_id is null
    and total + new.amount_cents > s.balance_cents then
    raise exception 'Payment plans already cover this amount; edit the existing plan to avoid double payment';
  end if;
  if new.card_transaction_id is not null then
    select * into strict t from transactions where id = new.card_transaction_id for update;
    if t.account_id <> s.account_id
      or t.amount_cents <> new.amount_cents
      or t.pending
      or t.stale
      or t.date > today
      or t.refund_of is not null
      or t.date <= s.closes_on then
      raise exception 'Card receipt must be an equal posted credit after statement close on this card';
    end if;
    if exists(select 1 from credit_uses where transaction_id = t.id) then
      raise exception 'Refund or benefit receipt cannot also be a card payment';
    end if;
    update transactions set spending_type = 'transfer' where id = t.id;
  end if;
  if new.bank_transaction_id is not null then
    select * into strict t from transactions where id = new.bank_transaction_id for update;
    if new.funding_account_id is null
      or t.account_id <> new.funding_account_id
      or t.amount_cents <> -new.amount_cents
      or t.pending
      or t.stale
      or t.date > today
      or t.refund_of is not null then
      raise exception 'Bank receipt must be an equal posted debit on the selected funding account';
    end if;
    update transactions set spending_type = 'transfer' where id = t.id;
  end if;
  return new;
end
$$;

create trigger payment_check
  before insert or update on card_payments
  for each row execute function validate_card_payment();

create function mark_card_payment() returns trigger
language plpgsql set search_path = public
as $$
declare
  k text;
  d text := coalesce(nullif(new.description, ''), new.memo);
  payment constant text := '(payment|pymt)\W*(-\W*)?(thank|received)|thank you|autopay|(online|mobile|electronic|internet|web)\W*(payment|pymt|pmt)';
  bank_side constant text := 'payment|pymt|epay|autopay|card|amex|american express|chase|capital one|barclay|citi|discover';
  strong constant text := '^(american express|amex)|credit crd|crcardpmt|^capital one|barclaycard|chase card ending|discover e-?payment|citi card online|applecard';
begin
  if tg_op = 'UPDATE' then
    if new.spending_type is distinct from old.spending_type or old.spending_type <> 'auto' then
      return new;
    end if;
  elsif new.spending_type <> 'auto' then
    return new;
  end if;
  select kind into k from accounts where id = new.account_id;
  if k = 'credit' and new.amount_cents > 0 and d ~* payment then
    new.spending_type := 'transfer';
    new.category := coalesce(nullif(btrim(new.category), ''), 'Transfer:Credit Card Payment');
    if tg_op = 'INSERT' then
      begin
        update transactions b
          set
            spending_type = 'transfer',
            category = coalesce(nullif(btrim(b.category), ''), 'Transfer:Credit Card Payment')
          where b.id = (
            select b2.id
            from transactions b2
            join accounts a on a.id = b2.account_id
            where a.kind in ('checking', 'savings')
              and b2.amount_cents = -new.amount_cents
              and abs(b2.date - new.date) <= 5
              and b2.spending_type = 'auto'
              and coalesce(nullif(b2.description, ''), b2.memo) ~* bank_side
            order by abs(b2.date - new.date)
            limit 1
          );
      exception
        when others then
          null;
      end;
    end if;
  elsif k in ('checking', 'savings')
    and new.amount_cents < 0
    and (
      d ~* strong
        or (
          d ~* bank_side
            and exists(
              select 1
              from transactions c
              join accounts a on a.id = c.account_id
              where a.kind = 'credit'
                and c.amount_cents = -new.amount_cents
                and abs(c.date - new.date) <= 5
                and c.spending_type = 'transfer'
                and c.category ilike '%credit card payment%'
            )
        )
    ) then
    new.spending_type := 'transfer';
    new.category := coalesce(nullif(btrim(new.category), ''), 'Transfer:Credit Card Payment');
  end if;
  return new;
end
$$;

create trigger card_payment_mark
  before insert or update of pending, spending_type, amount_cents, category, memo, description, date on transactions
  for each row execute function mark_card_payment();

create function link_card_payment() returns trigger
language plpgsql set search_path = public
as $$
declare
  ids uuid[];
  p card_payments;
begin
  if tg_op = 'UPDATE'
    and not ((old.pending and not new.pending) or (old.stale and not new.stale)) then
    return new;
  end if;
  if new.spending_type <> 'transfer'
    or new.amount_cents <= 0
    or new.pending
    or new.stale
    or new.refund_of is not null
    or coalesce(new.category, '') not ilike '%credit card payment%' then
    return new;
  end if;
  if exists(select 1 from card_payments where card_transaction_id = new.id) then
    return new;
  end if;
  select array_agg(st.id)
  into ids
  from card_statement_status st
  where st.account_id = new.account_id
    and st.closes_on < new.date
    and st.balance_cents > st.paid_cents;
  if cardinality(ids) is distinct from 1 then
    return new;
  end if;
  begin
    select *
    into p
    from card_payments
    where statement_id = ids[1]
      and card_transaction_id is null
      and (bank_transaction_id is null or amount_cents = new.amount_cents)
    order by scheduled_on, created_at
    limit 1
    for update;
    if p.id is null then
      insert into card_payments (
        statement_id, amount_cents, scheduled_on, scheduled, card_transaction_id, memo
      )
        values (ids[1], new.amount_cents, new.date, true, new.id, 'Posted payment (auto-linked)');
    elsif new.amount_cents < p.amount_cents then
      update card_payments set amount_cents = p.amount_cents - new.amount_cents where id = p.id;
      insert into card_payments (
        statement_id, amount_cents, scheduled_on, scheduled, funding_account_id,
        card_transaction_id, memo
      )
        values (
          ids[1], new.amount_cents, new.date, true, p.funding_account_id, new.id,
          'Posted payment (auto-linked)'
        );
    else
      update card_payments
        set amount_cents = new.amount_cents, scheduled_on = new.date, card_transaction_id = new.id
        where id = p.id;
    end if;
  exception
    when others then
      raise warning 'Card payment % not auto-linked: %', new.id, sqlerrm;
  end;
  return new;
end
$$;

create trigger card_payment_autolink
  after insert or update of pending, stale on transactions
  for each row execute function link_card_payment();

create function link_statement_payments() returns trigger
language plpgsql set search_path = public
as $$
declare
  t record;
  owed bigint := new.balance_cents;
begin
  for t in
    select x.id, x.amount_cents, x.date
    from transactions x
    where x.account_id = new.account_id
      and x.date > new.closes_on
      and x.amount_cents > 0
      and x.spending_type = 'transfer'
      and not x.pending
      and not x.stale
      and x.refund_of is null
      and coalesce(x.category, '') ilike '%credit card payment%'
      and not exists(select 1 from card_payments p where p.card_transaction_id = x.id)
      and not exists(
        select 1
        from card_statement_status o
        where o.account_id = new.account_id
          and o.id <> new.id
          and o.closes_on < x.date
          and o.balance_cents > o.paid_cents
      )
    order by x.date
  loop
    exit when owed <= 0;
    begin
      insert into card_payments (
        statement_id, amount_cents, scheduled_on, scheduled, card_transaction_id, memo
      )
        values (new.id, t.amount_cents, t.date, true, t.id, 'Posted payment (auto-linked)');
      owed := owed - t.amount_cents;
    exception
      when others then
        raise warning 'Card payment % not auto-linked to statement %: %', t.id, new.id, sqlerrm;
    end;
  end loop;
  return new;
end
$$;

create trigger card_statement_autolink
  after insert on card_statements
  for each row execute function link_statement_payments();

create function protect_card_payment_transaction() returns trigger
language plpgsql set search_path = public
as $$
begin
  if exists(
    select 1 from card_payments where card_transaction_id = old.id or bank_transaction_id = old.id
  ) then
    if new.spending_type <> 'transfer' then
      raise exception 'Linked card payments must remain transfers';
    end if;
    if new.date <= (now() at time zone 'America/Los_Angeles')::date
      and old.source = 'manual'
      and new.source = 'simplefin'
      and new.source_id is not null
      and old.manual_date is null
      and new.manual_date = old.date
      and (
        new.amount_cents, new.account_id, new.refund_of, new.pending, new.stale
      ) is not distinct from (old.amount_cents, old.account_id, old.refund_of, old.pending,
        old.stale)
      and not exists(
        select 1
        from card_payments p
        join card_statements s on s.id = p.statement_id
        where p.card_transaction_id = old.id and new.date <= s.closes_on
      ) then
      return new;
    end if;
    if (
      new.amount_cents, new.account_id, new.date, new.refund_of, new.pending, new.stale
    ) is distinct from (old.amount_cents, old.account_id, old.date, old.refund_of, old.pending,
      old.stale) then
      raise exception 'Unlink the payment record before changing its posted transaction';
    end if;
  end if;
  return new;
end
$$;

create trigger card_payment_guard
  before update on transactions
  for each row execute function protect_card_payment_transaction();

create function add_inquiries(rows jsonb) returns void
language plpgsql set search_path = public
as $$
declare
  r jsonb;
begin
  if rows is null
    or jsonb_typeof(rows) <> 'array'
    or jsonb_array_length(rows) not between 1 and 150 then
    raise exception 'Choose 1 to 150 inquiry records';
  end if;
  perform pg_advisory_xact_lock(hashtext('money-inquiries'));
  for r in select value from jsonb_array_elements(rows) loop
    if nullif(btrim(r ->> 'card_name'), '') is null then
      raise exception 'Lender name required';
    end if;
    if not exists(
      select 1
      from inquiries i
      where i.date = (r ->> 'date')::date
        and i.bureau = r ->> 'bureau'
        and lower(btrim(i.card_name)) = lower(btrim(r ->> 'card_name'))
        and i.card_id is not distinct from (r ->> 'card_id')::uuid
    ) then
      insert into inquiries (date, bureau, card_id, card_name, memo)
        values (
          (r ->> 'date')::date, r ->> 'bureau', (r ->> 'card_id')::uuid, btrim(r ->> 'card_name'),
          coalesce(r ->> 'memo', '')
        );
    end if;
  end loop;
end
$$;

create view card_statement_status with (security_invoker = true) as
select
  s.*,
  a.name as account_name,
  not exists(
    select 1
    from card_statements newer
    where newer.account_id = s.account_id and newer.closes_on > s.closes_on
  ) as latest,
  coalesce(p.paid_cents, 0)::bigint as paid_cents,
  coalesce(p.scheduled_cents, 0)::bigint as scheduled_cents,
  coalesce(p.planned_cents, 0)::bigint as planned_cents
from card_statements s
join accounts a on a.id = s.account_id
left join lateral (
  select
    sum(amount_cents) filter (where card_transaction_id is not null) as paid_cents,
    sum(amount_cents) filter (
      where card_transaction_id is null and (scheduled or bank_transaction_id is not null)
    ) as scheduled_cents,
    sum(amount_cents) filter (
      where card_transaction_id is null and not scheduled and bank_transaction_id is null
    ) as planned_cents
  from card_payments
  where statement_id = s.id
) p on true;

-- Deleted rows go to the archive.
create trigger archive_deleted before delete on cards
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on card_credits
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on credit_uses
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on card_statements
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on card_payments
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on inquiries
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on points_programs
  for each row execute function archive_deleted();

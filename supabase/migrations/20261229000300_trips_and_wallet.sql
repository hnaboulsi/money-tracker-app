-- Trips, flights and one-time travel credits, gift cards and store credit.

create table trips (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  destination text not null default '',
  starts_on date,
  ends_on date,
  cancelled boolean not null default false,
  memo text not null default '',
  transaction_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);

create table flights (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  status text not null default 'flown' check (status in ('flown', 'cancelled')),
  route text not null,
  airlines text not null default '',
  refs text not null default '',
  program text not null default '',
  points integer check (points >= 0),
  cash_cents bigint not null default 0 check (cash_cents >= 0),
  refunded_cents bigint not null default 0 check (refunded_cents >= 0),
  credits_used text not null default '',
  passengers text not null default '',
  memo text not null default '',
  verified boolean not null default false,
  transaction_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  needs_review boolean not null default false,
  cabin text check (cabin in ('economy', 'premium_economy', 'business', 'first')),
  kind text not null default 'flight' check (kind in ('flight', 'hotel')),
  fare_cents bigint check (fare_cents >= 0),
  extras_cents bigint not null default 0 check (extras_cents >= 0),
  my_cost_cents bigint check (my_cost_cents >= 0),
  rebooked_from uuid references flights on delete set null,
  trip_id uuid references trips on delete set null,
  check (rebooked_from <> id)
);
comment on table flights is
  'One row per booking. status cancelled: refunded_cents came back, cash_cents - refunded_cents is the cash lost. points: miles/points spent (program names the currency); verified = matched to card charges.';

create table trip_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references trips on delete cascade,
  kind text not null check (kind in ('hotel', 'car', 'train', 'activity', 'other')),
  title text not null check (btrim(title) <> ''),
  starts_on date not null,
  start_time time,
  ends_on date,
  confirmation text not null default '',
  address text not null default '',
  memo text not null default '',
  cash_cents bigint check (cash_cents >= 0),
  points integer check (points >= 0),
  program text not null default '',
  transaction_id uuid references transactions,
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index trip_items_trip_idx on trip_items (trip_id);

create table travel_credits (
  id uuid primary key default gen_random_uuid(),
  issuer text not null,
  owner text not null default 'Me',
  document text not null default '',
  kind text not null
    check (kind in (
      'cancellation', 'restored', 'repricing', 'goodwill', 'price_match', 'purchased', 'gift',
      'return', 'promo', 'other'
    )),
  amount_cents bigint not null check (amount_cents > 0),
  cost_cents bigint check (cost_cents >= 0),
  issued_on date,
  expires_on date,
  from_flight_id uuid references flights on delete set null,
  memo text not null default '',
  created_at timestamptz not null default now(),
  type text not null default 'travel'
    check (type in ('travel', 'gift_card', 'store_credit', 'promo')),
  name text not null default '',
  restrictions text not null default '',
  transaction_id uuid references transactions,
  trip_id uuid references trips on delete set null,
  expiry_status text not null default 'unknown'
    check (expiry_status in ('unknown', 'no_expiration', 'expired')),
  card_id uuid references cards on delete set null,
  constraint travel_credits_no_expiration_date
    check (expiry_status <> 'no_expiration' or expires_on is null)
);
comment on column travel_credits.expiry_status is
  'unknown uses expires_on when known; no_expiration means confirmed not to expire; expired records a confirmed expiration without requiring an invented date.';

create table travel_credit_uses (
  id uuid primary key default gen_random_uuid(),
  credit_id uuid not null references travel_credits on delete cascade,
  flight_id uuid references flights on delete set null,
  amount_cents bigint not null check (amount_cents > 0),
  used_on date,
  memo text not null default '',
  created_at timestamptz not null default now(),
  trip_id uuid references trips on delete set null,
  transaction_id uuid references transactions,
  avoidable_premium_cents bigint check (avoidable_premium_cents >= 0),
  expense_category text
    check (expense_category is null or length(btrim(expense_category)) between 1 and 200)
);
create index wallet_uses_credit_idx on travel_credit_uses (credit_id);
comment on column travel_credit_uses.expense_category is
  'Set to count this use as spending, only when buying the credit was not an expense. Null = the purchase of the credit is the expense.';

create function invalidate_flight_match() returns trigger
language plpgsql set search_path = public
as $$
begin
  if row(
    new.date, new.status, new.route, new.airlines, new.refs, new.cash_cents, new.refunded_cents
  ) is distinct from row(old.date, old.status, old.route, old.airlines, old.refs, old.cash_cents,
    old.refunded_cents) then
    new.verified = false;
  end if;
  return new;
end
$$;

create trigger flight_match_changed
  before update on flights
  for each row execute function invalidate_flight_match();

create function set_trip_transactions(p_trip uuid, p_add uuid[], p_remove uuid[]) returns uuid[]
language plpgsql set search_path = public
as $$
declare
  ids uuid[];
begin
  select transaction_ids into ids from trips where id = p_trip for update;
  if not found then
    raise exception 'That trip no longer exists';
  end if;
  if exists(
    select 1 from unnest(p_add) x where not exists(select 1 from transactions where id = x)
  ) then
    raise exception 'A transaction no longer exists';
  end if;
  select coalesce(array_agg(x order by first_seen), '{}')
  into ids
  from (
    select x, min(n) first_seen
    from unnest(ids || coalesce(p_add, '{}')) with ordinality u(x, n)
    where not (x = any(coalesce(p_remove, '{}')))
    group by x
  ) linked;
  update trips set transaction_ids = ids where id = p_trip;
  return ids;
end
$$;

create function lock_credit_use() returns trigger
language plpgsql set search_path = public
as $$
begin
  if tg_table_name = 'travel_credit_uses' then
    perform id from travel_credits where id = new.credit_id for no key update;
  else
    perform id from card_credits where id = new.credit_id for no key update;
  end if;
  return new;
end
$$;

create trigger lock_credit_use
  before insert or update on credit_uses
  for each row execute function lock_credit_use();

create trigger lock_credit_use
  before insert or update on travel_credit_uses
  for each row execute function lock_credit_use();

create function check_travel_credit_balance() returns trigger
language plpgsql set search_path = public
as $$
declare
  cid uuid := case
    when tg_table_name = 'travel_credits' then new.id
    else (to_jsonb(new) ->> 'credit_id')::uuid
  end;
begin
  if (
    select coalesce(sum(amount_cents), 0) from travel_credit_uses where credit_id = cid
  ) > (select amount_cents from travel_credits where id = cid) then
    raise exception 'That uses more of the credit than it holds';
  end if;
  return null;
end
$$;

create constraint trigger travel_credit_balance
  after insert or update on travel_credit_uses
  deferrable initially deferred
  for each row execute function check_travel_credit_balance();

create constraint trigger travel_credit_balance
  after update of amount_cents on travel_credits
  deferrable initially deferred
  for each row execute function check_travel_credit_balance();

create function validate_wallet_expense() returns trigger
language plpgsql set search_path = public
as $$
declare
  c travel_credits;
begin
  if new.expense_category is null then
    return new;
  end if;
  select * into c from travel_credits where id = new.credit_id for update;
  if not split_category_allowed(new.expense_category)
    or lower(split_part(btrim(new.expense_category), ':', 1)) = 'personal income'
    or c.type not in ('gift_card', 'store_credit')
    or new.used_on is null
    or new.transaction_id is not null then
    raise exception 'Categorized wallet spending needs a dated gift-card/store-credit use without a linked purchase';
  end if;
  if c.transaction_id is not null
    and exists(
      select 1 from transactions where id = c.transaction_id and spending_type <> 'transfer'
    ) then
    raise exception 'The credit acquisition is already an expense; classify it as a transfer before counting redemptions';
  end if;
  return new;
end
$$;

create trigger wallet_expense_check
  before insert or update on travel_credit_uses
  for each row execute function validate_wallet_expense();

create view travel_credit_status with (security_invoker = true) as
select
  c.id,
  c.issuer,
  c.owner,
  c.document,
  c.kind,
  c.amount_cents,
  c.cost_cents,
  c.issued_on,
  c.expires_on,
  c.from_flight_id,
  c.memo,
  c.created_at,
  c.type,
  c.name,
  c.restrictions,
  c.transaction_id,
  c.trip_id,
  coalesce(u.used, 0)::bigint as used_cents,
  (c.amount_cents - coalesce(u.used, 0))::bigint as remaining_cents,
  c.expiry_status,
  case
    when c.expiry_status = 'expired'
      or c.expires_on < (now() at time zone 'America/Los_Angeles')::date then 0
    else c.amount_cents - coalesce(u.used, 0)
  end::bigint as usable_cents,
  c.card_id
from travel_credits c
left join (
  select credit_id, sum(amount_cents) as used
  from travel_credit_uses
  group by credit_id
) u on u.credit_id = c.id;

-- Deleted rows go to the archive.
create trigger archive_deleted before delete on trips
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on flights
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on trip_items
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on travel_credits
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on travel_credit_uses
  for each row execute function archive_deleted();

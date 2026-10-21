-- Accounts, transactions, category splits, investments and subscriptions.

create extension if not exists pg_trgm with schema extensions;

create table app_owner (
  id uuid primary key
);

create function is_me() returns boolean
language sql stable security definer set search_path = public
as $$
  select exists(select 1 from app_owner where id = auth.uid())
$$;

create table app_settings (
  id boolean primary key default true check (id),
  refunds_in_purchase_month boolean not null default true,
  show_completed_followups boolean not null default false
);

insert into app_settings default values;

create table archive (
  id uuid primary key default gen_random_uuid(),
  table_name text not null,
  row jsonb not null,
  archived_at timestamptz not null default now(),
  deleted_txid bigint default txid_current()
);
comment on table archive is 'Deleted rows (any table), restorable with restore_archived(id).';
create index archive_archived_at on archive (archived_at desc);

create table accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  kind text not null default 'checking'
    check (kind in ('checking', 'savings', 'credit', 'cash', 'investment', 'other')),
  last4 text check (last4 ~ '^\d{4}$'),
  simplefin_id text unique,
  sync_start date,
  include_pending boolean not null default false,
  csv_mapping jsonb,
  created_at timestamptz not null default now(),
  balance_cents bigint,
  balance_at timestamptz,
  hidden boolean not null default false,
  flip_balance boolean not null default false,
  externally_paid boolean not null default false
);
comment on column accounts.balance_cents is
  'Balance reported by SimpleFIN at balance_at (null for manual/CSV-only accounts).';
comment on column accounts.hidden is
  'Closed/unused: shown under Hidden accounts, excluded from totals and quick add.';
comment on column accounts.flip_balance is
  'Bank reports this account''s balance with the opposite sign; sync negates it.';
comment on column accounts.externally_paid is
  'Purchases funded by someone else: show personal shares separately from cash paid.';

create table deleted_sources (
  account_id uuid not null references accounts on delete cascade,
  source_hash text not null,
  primary key (account_id, source_hash)
);

create table holdings (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts on delete cascade,
  symbol text not null default '',
  description text not null default '',
  shares numeric,
  cost_basis_cents bigint,
  market_value_cents bigint,
  source text not null default 'manual' check (source in ('manual', 'simplefin')),
  source_id text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint holdings_cost_basis_not_negative check (cost_basis_cents >= 0),
  constraint holdings_market_value_not_negative check (market_value_cents >= 0),
  constraint holdings_shares_not_negative check (shares >= 0)
);
create unique index holdings_source_uniq on holdings (account_id, source_id)
  where source_id is not null;
comment on column holdings.cost_basis_cents is 'Total cost basis of the position (null = unknown).';
comment on column holdings.market_value_cents is 'Current market value of the position.';

create table investment_snapshots (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts,
  date date not null,
  value_cents bigint not null,
  fetched_at timestamptz not null,
  source text not null default 'simplefin' check (source in ('simplefin', 'statement')),
  estimated boolean not null default false,
  unique (account_id, date)
);
comment on column investment_snapshots.estimated is
  'true = calculated from transactions (bank/card balances) or at cost (investments), not reported by a sync';

-- Turns raw bank text into a merchant name, for example 'SQ *CORNER CAFE 00412' to 'Corner Cafe'.
create function clean_merchant(raw text) returns text
language plpgsql immutable set search_path = public
as $$
declare
  s text := btrim(regexp_replace(coalesce(raw, ''), '\s+', ' ', 'g'));
  head text;
  out text;
  possessive boolean := coalesce(raw, '') ~ '[A-Za-z] S\s+(#|\d)';
begin
  -- Card feeds that send NAME (cut or padded to 20 characters), CITY ST, then the masked card.
  if s ~ '\sX{2,}[-X]*\d{4}$' then
    s := regexp_replace(s, '\s+X{2,}[-X]*\d{4}$', '');
    if s ~ '\s[A-Z]{2}$' then
      s := regexp_replace(s, '\s+[A-Z]{2}$', ''); -- state or country

      -- a Title Case city after an ALL-CAPS name, as in "CORNER CAFE Springfield"
      head := substring(s from '^(.*?[A-Z0-9*.])\s*[A-Z][a-z]+(?: [A-Z][a-z]+)*$');
      if head is not null and regexp_replace(head, '^AplPay ', '') !~ '[a-z]' then
        s := head;
      -- An ALL-CAPS city glued on at the 20-character mark. A tail under four letters means the
      -- name itself ran long.
      elsif length(s) > 20
        and (substr(s, 20, 1) = ' ' or substr(s, 21, 1) = ' ' or length(s) - 20 >= 4) then
        s := left(s, 20);
      end if;
    end if;
  end if;

  -- masked account numbers, card suffixes such as " - 1234" or "...123", MM/DD dates, ACH trailers
  s := regexp_replace(s, '\s*(X{2,}[-X]*\d+\S*|X{6,}\S*|\*{4,}\d+)', '', 'g');
  s := regexp_replace(s, '\s+(-\s*\d{4}|-?\s*\.{3}\d+|\d{2}/\d{2})$', '');
  s := regexp_replace(s, '\s+PPD ID:.*$', '');

  -- wallet and payment-processor prefixes, possibly stacked ("AplPay BT*DD *DOORDASH")
  s := regexp_replace(s, '^(AplPay\s+)?((TST|SQ|SP|PY|BT|DD|SNACK|GDP|PAYPAL|FD)\s?\*\s*)*', '');

  -- a word glued to a store or order number
  s := regexp_replace(s, '([A-Za-z]{3,})\d{5,}.*$', '\1');
  if s !~ '[a-z]' then
    -- Mixed-case text is already a name. In ALL-CAPS bank text, drop store and reference numbers.
    s := regexp_replace(s, '\s*#\s*\d+(\s+\d+)*', '', 'g');
    s := regexp_replace(s, '([A-Z])\d{5,}.*$', '\1');
    s := regexp_replace(s, '\s+\d{4,}(\s.*)?$', '');
    s := regexp_replace(s, '\*', ' ', 'g');
    s := btrim(regexp_replace(s, '\s+', ' ', 'g'), ' -');

    -- Title case, keeping abbreviations in capitals: no vowels (CVS, LLC), two letters, initials.
    select string_agg(
      case
        when w ~ '^([B-DF-HJ-NP-TV-XZ&]{2,4}|[A-Z]{2}|([A-Z]\.)+[A-Z]?)$'
          and w !~ '^(OF|TO|IN|AT|BY|ON|OR|AN|DE|LA|DA|LE|DU|EL|MY|NO|SO)$' then w
        else initcap(w)
      end,
      ' ' order by n
    )
    into s
    from regexp_split_to_table(s, ' ') with ordinality as x(w, n);
    s := regexp_replace(s, '''S\M', '''s', 'g');
    s := regexp_replace(regexp_replace(s, '\.Com\M', '.com', 'g'), '\.Ai\M', '.ai', 'g');
    if possessive then
      s := regexp_replace(s, '(\w) S$', '\1''s'); -- "TRADER JOE S #12" lost its apostrophe
    end if;
  end if;
  out := btrim(s, ' -');
  return case when out = '' then btrim(raw) else out end;
end
$$;

create table transactions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts,
  date date not null,
  amount_cents bigint not null,
  memo text not null,
  description text,
  category text,
  refund_of uuid references transactions,
  source text not null default 'manual' check (source in ('manual', 'simplefin', 'csv')),
  source_id text,
  pending boolean not null default false,
  stale boolean not null default false,
  matched_at timestamptz,
  manual_date date,
  created_at timestamptz not null default now(),
  note text,
  spending_type text not null default 'auto'
    check (spending_type in ('auto', 'expense', 'income', 'transfer')),
  refund_kind text check (refund_kind in ('reimbursement', 'refund', 'credit')),
  tags text[] default '{}' check (
    cardinality(tags) <= 20
    and array_position(tags, null) is null
    and (array_ndims(tags) is null or array_ndims(tags) = 1)
  ),
  display_name text generated always as (
    case when memo = description then clean_merchant(description) else memo end
  ) stored,
  bank_observed jsonb,
  search text generated always as (
    memo || ' ' || coalesce(note, '') || ' ' || coalesce(description, '')
  ) stored
);
create index transactions_date on transactions (date desc);
create index transactions_refund_of on transactions (refund_of) where refund_of is not null;
create index transactions_search on transactions using gin (search extensions.gin_trgm_ops);
create unique index transactions_source_uniq on transactions (account_id, source_id)
  where source_id is not null;
comment on column transactions.amount_cents is
  'Signed cents. Negative = money out (purchase), positive = money in (refund, credit, income).';
comment on column transactions.memo is 'The owner''s own description; the main searchable field.';
comment on column transactions.description is 'Raw bank description from SimpleFIN or CSV.';
comment on column transactions.refund_of is
  'For a refund or statement credit: the purchase it offsets.';
comment on column transactions.source_id is
  'SimpleFIN id, ref:<csv reference> or fp:<fingerprint>; unique per account.';
comment on column transactions.matched_at is 'Set when a bank row was merged into a manual entry.';
comment on column transactions.manual_date is
  'Original manual date of a merged entry, kept for undo.';
comment on column transactions.note is
  'The owner''s free-form note (who, why); memo is the short title.';
comment on column transactions.spending_type is
  'auto: negative expenses, positive income unless refund_of; transfer and income excluded from spending. Explicit expense overrides imported transfer categories.';
comment on column transactions.refund_kind is
  'For a row with refund_of: reimbursement (someone paid you back), refund (merchant), or credit (trade-in, card credit). Null = refund.';
comment on column transactions.tags is 'Owner labels, separate from categories.';

create table transaction_allocations (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references transactions on delete cascade,
  position integer not null check (position between 0 and 99),
  category text not null check (category = btrim(category) and length(category) between 1 and 200),
  amount_cents bigint not null check (amount_cents between 1 and 9007199254740991),
  description text not null default '' check (length(description) <= 2000),
  unique (transaction_id, position)
);

create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null check (length(btrim(name)) between 1 and 200),
  amount_cents bigint not null check (amount_cents between 0 and 750599937895082),
  interval text not null check (interval in ('monthly', 'yearly')),
  match text not null default '',
  cancelled_on date
);

create function archive_deleted() returns trigger
language plpgsql set search_path = public
as $$
declare
  saved jsonb := to_jsonb(old);
  linked_followup uuid;
begin
  if tg_table_name = 'transactions'
    and exists(
      select 1 from transaction_allocations where transaction_id = (saved ->> 'id')::uuid
    ) then
    saved := saved || jsonb_build_object(
      '_category_allocations', split_snapshot((saved ->> 'id')::uuid)
    );
  elsif tg_table_name = 'credit_uses' then
    select followup_id
    into linked_followup
    from followup_receipt_links
    where credit_use_id = (saved ->> 'id')::uuid;
    if found then
      saved := saved || jsonb_build_object('_followup_id', linked_followup);
    end if;
  elsif tg_table_name = 'trips' then
    saved := saved || jsonb_build_object(
      '_trip_flights', coalesce((select jsonb_agg(id) from flights where trip_id = old.id), '[]'),
      '_trip_items',
        coalesce((select jsonb_agg(to_jsonb(i)) from trip_items i where trip_id = old.id), '[]'),
      '_trip_credits',
        coalesce((select jsonb_agg(id) from travel_credits where trip_id = old.id), '[]'),
      '_trip_uses',
        coalesce((select jsonb_agg(id) from travel_credit_uses where trip_id = old.id), '[]')
    );
  end if;
  insert into archive (table_name, row) values (tg_table_name, saved);
  return old;
end
$$;

create function restore_archived(archive_id uuid) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a archive;
  cols text;
  item_cols text;
  rel uuid;
  rel_trip uuid;
  rel_row jsonb;
  child uuid;
begin
  if coalesce(current_setting('role', true), 'none') in ('authenticated', 'anon')
    and not is_me() then
    raise exception 'Not allowed';
  end if;
  select * into a from archive where id = archive_id for update;
  if not found then
    raise exception 'No archived row %', archive_id;
  end if;
  -- A benefit use that came from a follow-up is restored by matching the receipt again.
  if a.table_name = 'credit_uses' and a.row ? '_followup_id' then
    perform reconcile_followup(
      (a.row ->> '_followup_id')::uuid, (a.row ->> 'transaction_id')::uuid
    );
    delete from archive where id = archive_id;
    return a.table_name;
  end if;

  -- Let the bank import this transaction again.
  if a.table_name = 'transactions' and a.row ->> 'source_id' is not null then
    delete
      from deleted_sources
      where account_id = (a.row ->> 'account_id')::uuid
        and source_hash = encode(sha256(convert_to(a.row ->> 'source_id', 'UTF8')), 'hex');
  end if;
  select string_agg(quote_ident(column_name), ',')
  into cols
  from information_schema.columns
  where table_schema = 'public' and table_name = a.table_name and is_generated = 'NEVER';
  execute format(
    'insert into %I (%s) select %s from jsonb_populate_record(null::%I,$1)', a.table_name, cols,
    cols, a.table_name
  ) using a.row;
  if a.table_name = 'transactions' and a.row ? '_category_allocations' then
    insert into transaction_allocations (
      transaction_id, position, category, amount_cents, description
    )
      select
        (a.row ->> 'id')::uuid, (ord - 1)::integer, x ->> 'category',
        (x ->> 'amount_cents')::bigint, coalesce(x ->> 'description', '')
      from jsonb_array_elements(a.row -> '_category_allocations') with ordinality alloc(x, ord);
    perform check_category_allocations((a.row ->> 'id')::uuid);
  end if;
  if a.table_name = 'trips' then
    for rel in select value::uuid from jsonb_array_elements_text(a.row -> '_trip_flights') loop
      select trip_id into rel_trip from flights where id = rel for update;
      if not found then
        raise exception 'Saved trip flight % no longer exists', rel;
      end if;
      if rel_trip is not null and rel_trip <> (a.row ->> 'id')::uuid then
        raise exception 'Saved trip flight % is linked to a different trip', rel;
      end if;
      update flights set trip_id = (a.row ->> 'id')::uuid where id = rel and trip_id is null;
    end loop;
    for rel in select value::uuid from jsonb_array_elements_text(a.row -> '_trip_credits') loop
      select trip_id into rel_trip from travel_credits where id = rel for update;
      if not found then
        raise exception 'Saved trip credit % no longer exists', rel;
      end if;
      if rel_trip is not null and rel_trip <> (a.row ->> 'id')::uuid then
        raise exception 'Saved trip credit % is linked to a different trip', rel;
      end if;
      update travel_credits
        set trip_id = (a.row ->> 'id')::uuid
        where id = rel and trip_id is null;
    end loop;
    for rel in select value::uuid from jsonb_array_elements_text(a.row -> '_trip_uses') loop
      select trip_id into rel_trip from travel_credit_uses where id = rel for update;
      if not found then
        raise exception 'Saved trip credit use % no longer exists', rel;
      end if;
      if rel_trip is not null and rel_trip <> (a.row ->> 'id')::uuid then
        raise exception 'Saved trip credit use % is linked to a different trip', rel;
      end if;
      update travel_credit_uses
        set trip_id = (a.row ->> 'id')::uuid
        where id = rel and trip_id is null;
    end loop;
    for rel_row in select value from jsonb_array_elements(a.row -> '_trip_items') loop
      select string_agg(quote_ident(column_name), ',')
      into item_cols
      from information_schema.columns
      where table_schema = 'public' and table_name = 'trip_items' and is_generated = 'NEVER';
      execute format(
        'insert into trip_items (%s) select %s from jsonb_populate_record(null::trip_items,$1)',
        item_cols, item_cols
      ) using rel_row;
    end loop;
    delete
      from archive
      where table_name = 'trip_items'
        and row ->> 'trip_id' = (a.row ->> 'id')
        and row ->> 'id' in (
          select value ->> 'id' from jsonb_array_elements(a.row -> '_trip_items')
        );
  end if;

  delete from archive where id = archive_id;

  -- Then restore the rows a cascade deleted in the same transaction.
  if a.deleted_txid is not null and a.row ? 'id' then
    for child in
      select c.id
      from archive c
      where c.deleted_txid = a.deleted_txid
        and exists(
          select 1
          from pg_constraint k
          join pg_class ct on ct.oid = k.conrelid
          join pg_namespace ns on ns.oid = ct.relnamespace
          join pg_class pt on pt.oid = k.confrelid
          join pg_attribute att on att.attrelid = k.conrelid and att.attnum = k.conkey[1]
          where k.contype = 'f'
            and ns.nspname = 'public'
            and cardinality(k.conkey) = 1
            and ct.relname = c.table_name
            and pt.relname = a.table_name
            and c.row ->> att.attname = a.row ->> 'id'
        )
      order by c.archived_at, c.id
    loop
      if exists(select 1 from archive where id = child) then
        perform restore_archived(child);
      end if;
    end loop;
  end if;
  return a.table_name;
end
$$;

create function remember_deleted_source() returns trigger
language plpgsql set search_path = public
as $$
begin
  if old.source_id is not null then
    insert into deleted_sources
      values (
        old.account_id, encode(sha256(convert_to(old.source_id, 'UTF8')), 'hex')
      ) on conflict do nothing;
  end if;
  return old;
end
$$;

create trigger remember_deleted
  before delete on transactions
  for each row execute function remember_deleted_source();

create function skip_deleted_source() returns trigger
language plpgsql set search_path = public
as $$
begin
  if new.source_id is not null
    and exists(
      select 1
      from deleted_sources
      where account_id = new.account_id
        and source_hash = encode(sha256(convert_to(new.source_id, 'UTF8')), 'hex')
    ) then
    return null;
  end if;
  return new;
end
$$;

create trigger skip_deleted
  before insert on transactions
  for each row execute function skip_deleted_source();

create function guess_merchant_category() returns trigger
language plpgsql set search_path = public
as $$
declare
  merchant text;
  chosen text;
begin
  if exists(
    select 1 from archive a where a.table_name = 'transactions' and a.row ->> 'id' = new.id::text
  ) then
    return new;
  end if;
  if nullif(btrim(new.category), '') is not null
    and lower(btrim(new.category)) <> 'uncategorized' then
    return new;
  end if;
  merchant := lower(btrim(coalesce(nullif(btrim(new.description), ''), new.memo)));
  if new.source = 'simplefin' and merchant <> '' and new.amount_cents <> 0 then
    select min(t.category)
    into chosen
    from transactions t
    where lower(btrim(coalesce(nullif(btrim(t.description), ''), t.memo))) = merchant
      and sign(t.amount_cents) = sign(new.amount_cents)
      and t.id <> new.id
      and not t.pending
      and not t.stale
      and t.spending_type not in ('transfer', 'income')
      and t.refund_of is null
      and not exists(select 1 from unnest(coalesce(t.tags, '{}')) tag where lower(tag) = 'flagged')
      and not exists(select 1 from ious i where i.payment_id = t.id)
      and not exists(select 1 from transaction_allocations where transaction_id = t.id)
      and nullif(btrim(t.category), '') is not null
      and lower(btrim(t.category)) <> 'uncategorized'
    having count(*) >= 2 and count(distinct t.category) = 1;
  end if;
  new.category := nullif(chosen, 'Uncategorized');
  return new;
end
$$;

create trigger category_rule
  before insert on transactions
  for each row execute function guess_merchant_category();

create function classify_personal_income() returns trigger
language plpgsql set search_path = public
as $$
begin
  if new.spending_type = 'auto'
    and new.amount_cents > 0
    and new.refund_of is null
    and lower(split_part(btrim(new.category), ':', 1)) = 'personal income' then
    new.spending_type := 'income';
  end if;
  return new;
end
$$;

create trigger zz_personal_income
  before insert or update of category, spending_type, amount_cents, refund_of on transactions
  for each row execute function classify_personal_income();

create function check_refund_sign() returns trigger
language plpgsql set search_path = public
as $$
begin
  if new.amount_cents <= 0 then
    raise exception '% (%) is money out; only money that came in can pay back a purchase',
      new.memo, new.date;
  end if;
  if not exists(select 1 from transactions where id = new.refund_of and amount_cents < 0) then
    raise exception 'refund_of must be a purchase (a negative transaction)';
  end if;
  return new;
end
$$;

create trigger refund_sign
  before insert or update of refund_of on transactions
  for each row when (new.refund_of is not null) execute function check_refund_sign();

create function linked_credit_counts() returns trigger
language plpgsql set search_path = public
as $$
begin
  if new.refund_of is not null
    and new.spending_type in ('transfer', 'income')
    and (tg_op = 'INSERT' or old.refund_of is distinct from new.refund_of) then
    new.spending_type := 'auto';
  end if;
  return new;
end
$$;

create trigger a_linked_credit_counts
  before insert or update on transactions
  for each row execute function linked_credit_counts();

create function link_card_credit() returns trigger
language plpgsql set search_path = public
as $$
declare
  merchant text := upper(
    substring(coalesce(nullif(new.description, ''), new.memo) from '[A-Za-z]{3,}')
  );
begin
  if new.refund_of is not null
    or new.amount_cents <= 0
    or new.spending_type in ('transfer', 'income')
    or merchant is null
    or (select kind from accounts where id = new.account_id) <> 'credit' then
    return new;
  end if;
  new.refund_of := (
    select p.id
    from transactions p
    where p.account_id = new.account_id
      and p.amount_cents = -new.amount_cents
      and p.date between new.date - 90 and new.date
      and upper(
        substring(coalesce(nullif(p.description, ''), p.memo) from '[A-Za-z]{3,}')
      ) = merchant
      and p.spending_type not in ('transfer', 'income')
      and not exists(select 1 from transactions r where r.refund_of = p.id)
      and not exists(select 1 from reimbursement_links l where l.purchase_id = p.id)
    order by p.date desc
    limit 1
  );
  if new.refund_of is not null then
    new.refund_kind := 'refund';
  end if;
  return new;
end
$$;

create trigger credit_autolink
  before insert on transactions
  for each row execute function link_card_credit();

create function split_category_allowed(c text) returns boolean
language sql immutable set search_path = public
as $$
  select lower(btrim(coalesce(c, ''))) not in (
    'uncategorized', 'transfer', 'transfers', 'credit card payment', 'credit card payments',
    'payment', 'payments'
  )
    and coalesce(c, '') !~ '^\[.*\]$'
$$;

create function split_snapshot(p_id uuid) returns jsonb
language sql stable set search_path = public
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'category', category, 'amount_cents', amount_cents, 'description', description
      )
        order by position
    ),
    '[]'
  )
  from transaction_allocations
  where transaction_id = p_id
$$;

create function check_category_allocations(p_id uuid) returns void
language plpgsql set search_path = public
as $$
declare
  t transactions;
  n integer;
  total numeric;
begin
  select * into t from transactions where id = p_id for update;
  if not found then
    return;
  end if; -- transaction deletion cascades to its allocations
  select count(*), sum(amount_cents)
  into n, total
  from transaction_allocations
  where transaction_id = p_id;
  if n = 0 then
    return;
  end if;
  if n not between 2 and 100 then
    raise exception 'Use 2 to 100 allocations, or remove the split';
  end if;
  if t.amount_cents = 0
    or t.spending_type in ('income', 'transfer')
    or t.pending
    or t.stale
    or not split_category_allowed(t.category)
    and lower(btrim(coalesce(t.category, ''))) <> 'uncategorized'
      or exists(select 1 from ious where payment_id = p_id)
      or exists(
        select 1
        from transactions original
        where original.id = t.refund_of
          and (
            original.spending_type in ('income', 'transfer')
              or (
                original.spending_type <> 'expense'
                  and not split_category_allowed(original.category)
                  and lower(btrim(coalesce(original.category, ''))) <> 'uncategorized'
              )
          )
      ) then
    raise exception 'Only posted spending transactions or spending credits can be split; not income, transfers, card payments or IOU payment evidence';
  end if;
  if exists(
    select 1
    from transaction_allocations
    where transaction_id = p_id
      and not split_category_allowed(category)
      and lower(btrim(category)) <> 'transfer'
  ) then
    raise exception 'Choose spending categories for every allocation';
  end if;
  if total <> abs(t.amount_cents::numeric) then
    raise exception 'Allocations must total exactly % cents; got % cents',
      abs(t.amount_cents::numeric), total;
  end if;
end
$$;

create function lock_category_allocation() returns trigger
language plpgsql set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.transaction_id <> old.transaction_id then
    raise exception 'An allocation cannot move to another transaction';
  end if;
  perform id
    from transactions
    where id = coalesce(new.transaction_id, old.transaction_id)
    for update;
  return coalesce(new, old);
end
$$;

create trigger allocation_lock
  before insert or update or delete on transaction_allocations
  for each row execute function lock_category_allocation();

create function validate_category_allocation() returns trigger
language plpgsql set search_path = public
as $$
begin
  perform check_category_allocations(coalesce(new.transaction_id, old.transaction_id));
  return null;
end
$$;

create constraint trigger allocation_total
  after insert or update or delete on transaction_allocations
  deferrable initially deferred
  for each row execute function validate_category_allocation();

create function protect_category_allocations() returns trigger
language plpgsql set search_path = public
as $$
begin
  if exists(select 1 from transaction_allocations where transaction_id = new.id) then
    if new.amount_cents <> old.amount_cents then
      raise exception 'Remove the category split before changing the transaction amount';
    end if;
    if new.spending_type in ('income', 'transfer')
      or new.pending
      or new.stale
      or (
        not split_category_allowed(new.category)
          and lower(btrim(coalesce(new.category, ''))) <> 'uncategorized'
      ) then
      raise exception 'Remove the category split before making this transaction non-spending';
    end if;
  end if;
  return new;
end
$$;

create trigger category_split_guard
  before update on transactions
  for each row execute function protect_category_allocations();

create function add_transaction_atomic(payload jsonb) returns uuid
language plpgsql set search_path = public
as $$
declare
  result uuid;
  item jsonb;
begin
  if nullif(btrim(payload ->> 'memo'), '') is null
    or coalesce((payload ->> 'amount_cents')::bigint, 0) = 0 then
    raise exception 'Memo and nonzero amount are required';
  end if;
  insert into transactions (account_id, date, amount_cents, memo, category, note)
    values (
      (payload ->> 'account_id')::uuid,
      coalesce((payload ->> 'date')::date, (now() at time zone 'America/Los_Angeles')::date),
      (payload ->> 'amount_cents')::bigint, btrim(payload ->> 'memo'),
      nullif(payload ->> 'category', ''), nullif(payload ->> 'note', '')
    )
    returning id into result;
  for item in select * from jsonb_array_elements(coalesce(payload -> 'ious', '[]')) loop
    insert into ious (person_id, amount_cents, date, memo, transaction_id)
      values (
        (item ->> 'person_id')::uuid, (item ->> 'amount_cents')::bigint,
        coalesce((payload ->> 'date')::date, (now() at time zone 'America/Los_Angeles')::date),
        payload ->> 'memo', result
      );
  end loop;
  return result;
end
$$;

create function ensure_named_record(target text, label text) returns uuid
language plpgsql set search_path = public
as $$
declare
  result uuid;
begin
  if target not in ('people', 'points_programs') or nullif(btrim(label), '') is null then
    raise exception 'Invalid named record';
  end if;
  execute format(
    'select id from %I where lower(name)=lower($1)', target
  ) into result using btrim(label);
  if result is null then
    execute format(
      'insert into %I(name) values($1) returning id', target
    ) into result using btrim(label);
  end if;
  return result;
end
$$;

create function remove_tracker_item(kind text, item_name text) returns uuid
language plpgsql set search_path = public
as $$
declare
  result uuid;
begin
  if kind = 'account' then
    select id into result from accounts where lower(name) = lower(btrim(item_name));
    if result is null then
      raise exception 'No account named %', item_name;
    end if;
    if exists(select 1 from transactions where account_id = result) then
      raise exception 'Account % has transactions; hide it instead', item_name;
    end if;
    delete from accounts where id = result;
  else
    raise exception 'Unknown item kind %', kind;
  end if;
  if result is null then
    raise exception 'Nothing named % to remove', item_name;
  end if;
  return result;
end
$$;

-- Current balance per account: the bank's number when there is one, else holdings, else posted activity.
create view account_balances with (security_invoker = on) as
with holdings as (
  select
    account_id,
    sum(market_value_cents)::bigint as value_cents,
    count(*) as n,
    bool_and(market_value_cents is not null) as complete,
    bool_or(source = 'manual' or market_value_cents is null) as estimated
  from holdings
  group by account_id
), activity as (
  select account_id, sum(amount_cents)::bigint as value_cents, count(*) as n
  from transactions
  where not pending and not stale
  group by account_id
)
select
  a.id,
  a.name,
  a.kind,
  coalesce(
    a.balance_cents,
    case when a.kind = 'investment' then h.value_cents end,
    x.value_cents,
    0
  )::bigint as balance_cents,
  a.hidden,
  case
    when a.balance_cents is not null then 'reported'
    when a.kind = 'investment' and h.value_cents is not null then 'holdings'
    when x.n is not null then 'activity'
    else 'unknown'
  end as balance_source,
  a.balance_cents is not null
    or (a.kind = 'investment' and h.n is not null and h.complete) as balance_complete,
  a.balance_cents is null
    and ((a.kind = 'investment' and h.estimated) or (h.n is null and x.n is not null))
    as balance_estimated
from accounts a
left join holdings h on h.account_id = a.id
left join activity x on x.account_id = a.id;
comment on view account_balances is 'Current balance per account (bank-reported when available).';

create view holding_gains with (security_invoker = on) as
select
  h.*,
  a.name as account_name,
  h.market_value_cents - h.cost_basis_cents as gain_cents,
  round(
    100.0 * (h.market_value_cents - h.cost_basis_cents) / nullif(h.cost_basis_cents, 0), 2
  ) as gain_pct
from holdings h
join accounts a on a.id = h.account_id;
comment on view holding_gains is 'Holdings with unrealized gain = market value - cost basis, and gain %.';

create view category_counts with (security_invoker = true) as
select category, count(distinct id) as n
from (
  select t.id, t.category
  from transactions t
  where nullif(btrim(t.category), '') is not null
    and not exists(select 1 from transaction_allocations where transaction_id = t.id)
  union all
  select transaction_id, category
  from transaction_allocations
) c
group by category;

-- Merchant refunds that add up to more than the purchase, with a dollar of tolerance.
create view over_refunded_purchases with (security_invoker = true) as
select
  p.id,
  p.date,
  p.memo,
  p.account_id,
  -p.amount_cents as paid_cents,
  sum(c.amount_cents)::bigint as back_cents,
  count(*)::int as credits
from transactions p
join transactions c on c.refund_of = p.id
where c.refund_kind is distinct from 'credit'
group by p.id, p.date, p.memo, p.account_id, p.amount_cents
having sum(c.amount_cents) > -p.amount_cents + 100;

-- Deleted rows go to the archive.
create trigger archive_deleted before delete on accounts
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on holdings
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on investment_snapshots
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on transactions
  for each row execute function archive_deleted();
create trigger archive_deleted before delete on subscriptions
  for each row execute function archive_deleted();

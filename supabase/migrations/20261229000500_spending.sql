-- What counts as spending, and what still needs a category.

-- The one definition of "spending", shared by every page, the export and the MCP tools.
-- Each row is a signed amount in a category: purchases are positive, money back is negative.
-- Money back takes the category of the purchase it pays back. app_settings decides whether it
-- also takes the purchase's date or keeps its own.

-- No SET clause, so Postgres can inline this into spending_entries.
create function non_spending_category(c text) returns boolean
language sql immutable
as $$
  select pg_catalog.lower(pg_catalog.split_part(pg_catalog.btrim(coalesce(c, '')), ':', 1)) in (
    'transfer', 'transfers', 'credit card payment', 'credit card payments', 'payment', 'payments'
  )
$$;

create view spending_entries with (security_invoker = true) as
with counted as (
  -- Posted transactions that count: purchases, refunds of a counted purchase, categorized credits.
  select
    t.id,
    case
      when t.refund_of is not null
        and coalesce((select refunds_in_purchase_month from app_settings), true)
        then original.date
      else t.date
    end as date,
    t.memo,
    t.account_id,
    coalesce(
      nullif(btrim(case when t.refund_of is not null then original.category else t.category end), ''),
      'Uncategorized'
    ) as category,
    -- A payment that settles up for a purchase on someone else's card is not a second purchase.
    case
      when t.amount_cents < 0
        and not exists(select 1 from transaction_allocations a where a.transaction_id = t.id)
        then -t.amount_cents - coalesce(settled.amount_cents, 0)::bigint
      else -t.amount_cents
    end as spent_cents,
    t.note,
    t.refund_of
  from transactions t
  left join transactions original on original.id = t.refund_of
  left join (
    select i.transaction_id, sum(i.amount_cents) as amount_cents
    from ious i
    join transactions purchase on purchase.id = i.settlement_for
    join accounts funding on funding.id = purchase.account_id and funding.externally_paid
    where i.is_settlement
    group by i.transaction_id
  ) settled on settled.transaction_id = t.id
  where not t.pending
    and not t.stale
    and (t.refund_of is null or (not original.pending and not original.stale))
    and t.spending_type not in ('transfer', 'income')
    and coalesce(original.spending_type, 'auto') not in ('transfer', 'income')
    -- Money in counts only when it pays back a purchase, is split, or has a category.
    and (
      t.amount_cents < 0
      or (
        t.amount_cents > 0
        and (
          original.amount_cents < 0
          or exists(select 1 from transaction_allocations where transaction_id = t.id)
          or (
            t.refund_of is null
            and nullif(btrim(t.category), '') is not null
            and t.category <> 'Uncategorized'
          )
        )
      )
    )
    -- Transfer and card-payment categories never count, unless split or marked as an expense.
    and (
      exists(
        select 1 from transaction_allocations where transaction_id = coalesce(original.id, t.id)
      )
      or coalesce(original.spending_type, t.spending_type) = 'expense'
      or (
        not non_spending_category(
          case when t.refund_of is not null then original.category else t.category end
        )
        and coalesce(
          case when t.refund_of is not null then original.category else t.category end, ''
        ) !~ '^\[.*\]$'
      )
    )
    -- Money that repays an IOU is counted once, in the repayment branch below.
    and not exists(select 1 from ious r where r.payment_id = t.id)
),
entries as (
  -- 1. The transactions themselves.
  select
    c.id,
    c.date,
    c.memo,
    c.account_id,
    c.category,
    c.spent_cents,
    c.note,
    c.refund_of,
    c.id as entry_id,
    'transaction' as entry_kind,
    case
      when exists(select 1 from transaction_allocations where transaction_id = c.id) then c.id
      else c.refund_of
    end as split_source
  from counted c

  union all

  -- 2. The part of an income deposit that pays back a purchase, such as a work expense.
  select
    d.id,
    case
      when coalesce((select refunds_in_purchase_month from app_settings), true) then c.date
      else d.date
    end,
    d.memo,
    d.account_id,
    c.category,
    -l.amount_cents,
    d.note,
    c.id,
    l.id,
    'transaction',
    c.id
  from reimbursement_links l
  join counted c on c.id = l.purchase_id and c.refund_of is null
  join transactions d on d.id = l.deposit_id and not d.pending and not d.stale

  union all

  -- 3. Repayments of an IOU, through the bank or in cash.
  select
    coalesce(pay.id, c.id),
    case
      when coalesce((select refunds_in_purchase_month from app_settings), true) then c.date
      else coalesce(pay.date, i.date)
    end,
    coalesce(pay.memo, 'Cash repayment: ' || c.memo),
    c.account_id,
    c.category,
    i.amount_cents,
    coalesce(pay.note, nullif(i.memo, '')),
    c.id,
    i.id,
    case when i.cash then 'cash_repayment' else 'bank_repayment' end,
    c.id
  from ious i
  join counted c on c.id = i.transaction_id and c.refund_of is null and c.spent_cents > 0
  left join transactions pay on pay.id = i.payment_id
  where not exists(select 1 from accounts a where a.id = c.account_id and a.externally_paid)
    and (
      i.cash
      or (pay.id is not null and not pay.pending and not pay.stale and pay.spending_type <> 'income')
    )

  union all

  -- 4. Other people's shares of a purchase on an account someone else pays, whether repaid or not.
  select
    c.id,
    c.date,
    'Others’ share: ' || c.memo,
    c.account_id,
    c.category,
    -least(
      greatest(0, c.spent_cents - coalesce(back.refunded, 0)),
      greatest(0, shares.others - coalesce(back.reimbursed, 0))
    )::bigint,
    c.note,
    c.id,
    md5(c.id::text || ':external-share')::uuid,
    'external_share',
    c.id
  from counted c
  join accounts a on a.id = c.account_id and a.externally_paid
  join lateral (
    select coalesce(sum(greatest(0, owed)), 0)::bigint as others
    from (
      select sum(amount_cents) filter (where payment_id is null and not cash) as owed
      from ious
      where transaction_id = c.id and not pledge
      group by person_id
      having sum(amount_cents) filter (
        where amount_cents > 0 and payment_id is null and not cash
      ) > 0
    ) per_person
  ) shares on shares.others > 0
  left join lateral (
    select
      sum(amount_cents) filter (where refund_kind is distinct from 'reimbursement') as refunded,
      sum(amount_cents) filter (where refund_kind = 'reimbursement') as reimbursed
    from transactions
    where refund_of = c.id and not pending and not stale
  ) back on true
  where c.refund_of is null and c.spent_cents > 0
),
splits as (
  -- Running totals let each split take an exact number of cents, with no rounding left over.
  select
    a.*,
    sum(a.amount_cents) over running as cumulative,
    sum(a.amount_cents) over whole as total,
    sum(a.spend_cents) over running as spend_cumulative,
    sum(a.spend_cents) over whole as spend_total
  from (
    select
      *,
      case
        when non_spending_category(category)
          or lower(split_part(btrim(category), ':', 1)) = 'personal income' then 0
        else amount_cents
      end as spend_cents
    from transaction_allocations
  ) a
  window
    whole as (partition by a.transaction_id),
    running as (partition by a.transaction_id order by a.position)
),
priced as (
  -- One row per entry, or one per split. Refunds divide over every split of the purchase;
  -- repayments and shares divide over its spending splits only.
  select
    e.id,
    e.date,
    e.memo,
    e.account_id,
    coalesce(s.category, e.category) as category,
    case
      when s.id is null then e.spent_cents
      when e.entry_kind in ('bank_repayment', 'cash_repayment', 'external_share')
        and s.spend_total > 0
        then (
          trunc(e.spent_cents * s.spend_cumulative / s.spend_total)
          - trunc(e.spent_cents * (s.spend_cumulative - s.spend_cents) / s.spend_total)
        )::bigint
      else (
        trunc(e.spent_cents * s.cumulative / s.total)
        - trunc(e.spent_cents * (s.cumulative - s.amount_cents) / s.total)
      )::bigint
    end as spent_cents,
    e.note,
    e.refund_of,
    case
      when s.id is null then e.entry_id
      else md5(e.entry_id::text || ':' || s.id::text)::uuid
    end as entry_id,
    e.entry_kind,
    s.id as allocation_id,
    nullif(s.description, '') as allocation_description,
    coalesce(
      (select m.display_name from transactions m where m.id = e.id and m.memo = e.memo), e.memo
    ) as display_name
  from entries e
  left join splits s on s.transaction_id = e.split_source
  where s.id is null
    or (
      not non_spending_category(s.category)
      and lower(split_part(btrim(s.category), ':', 1)) <> 'personal income'
    )

  union all

  -- Gift card and store credit uses the owner chose to count, when buying the credit did not count.
  select
    u.id,
    u.used_on,
    c.issuer,
    null::uuid,
    u.expense_category,
    u.amount_cents,
    u.memo,
    null::uuid,
    u.id,
    'wallet_use',
    null::uuid,
    null::text,
    c.issuer
  from travel_credit_uses u
  join travel_credits c on c.id = u.credit_id
  where u.expense_category is not null
    and u.used_on is not null
    and u.transaction_id is null
    and c.type in ('gift_card', 'store_credit')
    and (
      c.transaction_id is null
      or exists(
        select 1 from transactions t where t.id = c.transaction_id and t.spending_type = 'transfer'
      )
    )
)
select
  id,
  date,
  memo,
  account_id,
  category,
  spent_cents,
  note,
  refund_of,
  entry_id,
  entry_kind,
  allocation_id,
  allocation_description,
  display_name
from priced
where spent_cents <> 0;
comment on view spending_entries is
  'Shared spending policy: posted expenses; linked refunds and IOU repayments (bank or cash) lower the purchase category (refund_of = purchase); no pending/stale, income/transfers or payment categories. entry_id is unique per row.';

-- Posted rows still waiting for a category, minus payments that only settle up for someone else's card.
create view uncategorized_transactions with (security_invoker = true) as
select
  t.id,
  t.account_id,
  t.date,
  t.amount_cents,
  t.memo,
  t.description,
  t.category,
  t.refund_of,
  t.source,
  t.source_id,
  t.pending,
  t.stale,
  t.matched_at,
  t.manual_date,
  t.created_at,
  t.note,
  t.search,
  t.spending_type,
  t.refund_kind,
  t.tags,
  t.display_name
from transactions t
where (nullif(btrim(t.category), '') is null or lower(btrim(t.category)) = 'uncategorized')
  and not t.pending
  and not t.stale
  and t.spending_type not in ('transfer', 'income')
  and t.refund_of is null
  and not exists(select 1 from ious where payment_id = t.id)
  and not exists(select 1 from transaction_allocations where transaction_id = t.id)
  and not (
    t.amount_cents < 0
    and coalesce(
      (
        select sum(i.amount_cents)
        from ious i
        join transactions p on p.id = i.settlement_for
        join accounts a on a.id = p.account_id and a.externally_paid
        where i.transaction_id = t.id and i.is_settlement
      ),
      0
    ) >= -t.amount_cents
  );

create function transactions_in_category(
  p_category text,
  p_uncategorized boolean default false
) returns setof transactions
language sql stable set search_path = public
as $$
  select t.*
  from transactions t
  where (not p_uncategorized or t.id in (select id from uncategorized_transactions))
    and exists(
      select 1
      from (
        select a.category
        from transaction_allocations a
        where a.transaction_id = t.id
        union all
        select a.category
        from transaction_allocations a
        where a.transaction_id = t.refund_of
          and not exists(select 1 from transaction_allocations where transaction_id = t.id)
        union all
        select coalesce(p.category, t.category)
        from (select 1) dummy
        left join transactions p on p.id = t.refund_of
        where not exists(
          select 1
          from transaction_allocations
          where transaction_id = t.id or transaction_id = t.refund_of
        )
      ) c
      where lower(category) = lower(p_category)
        or left(lower(category), length(p_category) + 1) = lower(p_category) || ':'
    )
$$;

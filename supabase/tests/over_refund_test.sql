\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('2e000000-0000-4000-8000-000000000001', 'Over refund', 'credit');
insert into transactions (id, account_id, date, amount_cents, memo, source)
  values
    (
      '2f000000-0000-4000-8000-000000000001', '2e000000-0000-4000-8000-000000000001', '2026-01-05',
      -10000, 'Flight', 'simplefin'
    ),
    (
      '2f000000-0000-4000-8000-000000000002', '2e000000-0000-4000-8000-000000000001', '2026-01-06',
      10000, 'Airline credit', 'simplefin'
    ),
    (
      '2f000000-0000-4000-8000-000000000003', '2e000000-0000-4000-8000-000000000001', '2026-02-10',
      4000, 'Partial refund', 'simplefin'
    ),
    (
      '2f000000-0000-4000-8000-000000000004', '2e000000-0000-4000-8000-000000000001', '2026-03-01',
      -10000, 'Second purchase', 'simplefin'
    ),
    (
      '2f000000-0000-4000-8000-000000000005', '2e000000-0000-4000-8000-000000000001', '2026-03-02',
      10100, 'Refund a dollar over', 'simplefin'
    );
update transactions
  set refund_of = '2f000000-0000-4000-8000-000000000001', refund_kind = 'credit'
  where id = '2f000000-0000-4000-8000-000000000002';
do $$
declare
  added uuid;
begin
  assert not exists(
    select 1 from over_refunded_purchases where id = '2f000000-0000-4000-8000-000000000001'
  ),
    'exactly refunded is not over';
  update transactions
    set refund_of = '2f000000-0000-4000-8000-000000000001', refund_kind = 'refund'
    where id = '2f000000-0000-4000-8000-000000000003';

  -- a card statement credit stacked on a real refund is not an over-refund
  assert not exists(
    select 1 from over_refunded_purchases where id = '2f000000-0000-4000-8000-000000000001'
  ),
    'credit kind is excluded';
  update transactions set refund_kind = 'refund' where id = '2f000000-0000-4000-8000-000000000002';
  assert(
    select back_cents from over_refunded_purchases where id = '2f000000-0000-4000-8000-000000000001'
  ) = 14000;
  assert(
    select credits from over_refunded_purchases where id = '2f000000-0000-4000-8000-000000000001'
  ) = 2;

  -- excess of $1.00 or less is ignored; $1.01 is flagged
  update transactions
    set refund_of = '2f000000-0000-4000-8000-000000000004', refund_kind = 'refund'
    where id = '2f000000-0000-4000-8000-000000000005';
  assert not exists(
    select 1 from over_refunded_purchases where id = '2f000000-0000-4000-8000-000000000004'
  ),
    'a dollar over is ignored';
  update transactions set amount_cents = 10101 where id = '2f000000-0000-4000-8000-000000000005';
  assert exists(
    select 1 from over_refunded_purchases where id = '2f000000-0000-4000-8000-000000000004'
  ),
    '$1.01 over is flagged';

  -- a statement closing after the owner's (Pacific) today is refused
  begin
    insert into card_statements (account_id, closes_on, due_on, balance_cents)
      values (
        '2e000000-0000-4000-8000-000000000001',
        (now() at time zone 'America/Los_Angeles')::date + 1,
        (now() at time zone 'America/Los_Angeles')::date + 25, 100
      );
    raise exception 'future statement accepted';
  exception
    when raise_exception then
      if sqlerrm = 'future statement accepted' then
        raise;
      end if;
  end;

  -- no function falls back to the database's UTC date
  assert not exists(
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and pg_get_functiondef(p.oid) ilike '%current_date%'
  ),
    (
      select string_agg(p.proname, ', ')
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.prokind = 'f'
        and pg_get_functiondef(p.oid) ilike '%current_date%'
    );

  -- a transaction added without a date lands on the Pacific date
  added := add_transaction_atomic(
    '{"account_id":"2e000000-0000-4000-8000-000000000001","amount_cents":-100,"memo":"No date"}'
  );
  assert(
    select date from transactions where id = added
  ) = (now() at time zone 'America/Los_Angeles')::date;
end
$$;
rollback;

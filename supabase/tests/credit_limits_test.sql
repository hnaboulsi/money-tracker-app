\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  card uuid;
  benefit uuid;
  credit uuid;
  used uuid;
  archived uuid;
begin
  assert benefit_period_start(
    '2026-02-27', 'monthly', 'anniversary', '2025-01-31'
  ) = date '2026-01-31';
  assert benefit_period_start(
    '2026-02-28', 'monthly', 'anniversary', '2025-01-31'
  ) = date '2026-02-28';
  assert benefit_period_start(
    '2028-02-29', 'annual', 'anniversary', '2024-02-29'
  ) = date '2028-02-29';
  assert benefit_period_start(
    '2027-03-01', 'annual', 'anniversary', '2024-02-29'
  ) = date '2027-02-28';
  assert benefit_period_start('2026-10-20', 'quarterly', 'calendar', null) = date '2026-10-01';
  assert benefit_period_start('2026-10-20', 'semiannual', 'calendar', null) = date '2026-07-01';
  insert into cards (name, open_date) values ('Limit test', '2025-01-31') returning id into card;
  insert into card_credits (card_id, name, amount_cents, period, resets)
    values (card, 'Monthly', 10000, 'monthly', 'anniversary')
    returning id into benefit;
  insert into credit_uses (credit_id, date, amount_cents)
    values (benefit, '2026-02-27', 7500), (benefit, '2026-02-28', 7500);
  set constraints all immediate;
  begin
    insert into credit_uses (credit_id, date, amount_cents) values (benefit, '2026-03-01', 2501);
    raise exception 'overspend accepted';
  exception
    when raise_exception then
      if sqlerrm = 'overspend accepted' then
        raise;
      end if;
  end;
  begin
    update card_credits set amount_cents = 7000 where id = benefit;
    raise exception 'reduction accepted';
  exception
    when raise_exception then
      if sqlerrm = 'reduction accepted' then
        raise;
      end if;
  end;
  begin
    update credit_uses set amount_cents = 11000 where credit_id = benefit and date = '2026-02-28';
    raise exception 'use edit accepted';
  exception
    when raise_exception then
      if sqlerrm = 'use edit accepted' then
        raise;
      end if;
  end;
  begin
    update cards set open_date = '2025-01-01' where id = card;
    raise exception 'anchor edit accepted';
  exception
    when raise_exception then
      if sqlerrm = 'anchor edit accepted' then
        raise;
      end if;
  end;
  begin
    update card_credits set period = 'annual' where id = benefit;
    raise exception 'period edit accepted';
  exception
    when raise_exception then
      if sqlerrm = 'period edit accepted' then
        raise;
      end if;
  end;
  select id into used from credit_uses where credit_id = benefit and date = '2026-02-28';
  delete from credit_uses where id = used;
  select id
  into archived
  from archive
  where table_name = 'credit_uses' and row ->> 'id' = used::text;
  insert into credit_uses (credit_id, date, amount_cents) values (benefit, '2026-02-28', 5000);
  begin
    perform restore_archived(archived);
    raise exception 'benefit restore accepted';
  exception
    when raise_exception then
      if sqlerrm = 'benefit restore accepted' then
        raise;
      end if;
  end;
  assert exists(select 1 from archive where id = archived);
  insert into travel_credits (issuer, kind, amount_cents)
    values ('Limit test', 'other', 10000)
    returning id into credit;
  insert into travel_credit_uses (credit_id, amount_cents)
    values (credit, 7500)
    returning id into used;
  begin
    update travel_credits set amount_cents = 7000 where id = credit;
    raise exception 'wallet reduction accepted';
  exception
    when raise_exception then
      if sqlerrm = 'wallet reduction accepted' then
        raise;
      end if;
  end;
  delete from travel_credit_uses where id = used;
  select id
  into archived
  from archive
  where table_name = 'travel_credit_uses' and row ->> 'id' = used::text;
  insert into travel_credit_uses (credit_id, amount_cents) values (credit, 5000);
  begin
    perform restore_archived(archived);
    raise exception 'wallet restore accepted';
  exception
    when raise_exception then
      if sqlerrm = 'wallet restore accepted' then
        raise;
      end if;
  end;
end
$$;
rollback;
\echo credit limit tests passed

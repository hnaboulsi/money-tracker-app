\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  credit uuid;
  used uuid;
  log_id uuid;
  person uuid;
  card uuid;
  benefit uuid;
  benefit_use uuid;
  inquiry uuid;
  debt uuid;
  purchase uuid;
  followup uuid;
  account uuid;
begin
  insert into travel_credits (issuer, kind, amount_cents)
    values ('Fixture', 'other', 10000)
    returning id into credit;
  insert into travel_credit_uses (credit_id, amount_cents, memo)
    values (credit, 5000, 'old')
    returning id into used;
  log_id := edit_record_now(
    'travel_credit_uses', used, '{"amount_cents":6000,"memo":"new"}',
    '{"amount_cents":5000,"memo":"old"}'
  );
  assert(
    select amount_cents = 6000 and memo = 'new' and credit_id = credit
    from travel_credit_uses
    where id = used
  );
  assert(select "before" ->> 'memo' = 'old' and result_id = used from change_log where id = log_id);
  begin
    perform edit_record_now('travel_credit_uses', used, '{"memo":"lost"}', '{"memo":"old"}');
    raise exception 'stale edit accepted';
  exception
    when raise_exception then
      if sqlerrm = 'stale edit accepted' then
        raise;
      end if;
  end;
  begin
    perform edit_record_now('travel_credit_uses', used, '{"credit_id":null}', '{"credit_id":null}');
    raise exception 'protected field accepted';
  exception
    when raise_exception then
      if sqlerrm = 'protected field accepted' then
        raise;
      end if;
  end;
  set constraints all immediate;
  begin
    perform edit_record_now(
      'travel_credit_uses', used, '{"amount_cents":11000}', '{"amount_cents":6000}'
    );
    raise exception 'overspending accepted';
  exception
    when raise_exception then
      if sqlerrm = 'overspending accepted' then
        raise;
      end if;
  end;
  assert(select amount_cents = 6000 from travel_credit_uses where id = used);
  insert into people (name) values ('MCP fixture') returning id into person;
  perform edit_record_now('people', person, '{"name":"MCP renamed"}', '{"name":"MCP fixture"}');
  insert into cards (name, open_date)
    values ('MCP fixture card', '2025-01-01')
    returning id into card;
  insert into card_credits (card_id, name, amount_cents, period)
    values (card, 'Fixture', 10000, 'annual')
    returning id into benefit;
  insert into credit_uses (credit_id, date, amount_cents)
    values (benefit, '2026-01-01', 1000)
    returning id into benefit_use;
  perform edit_record_now(
    'credit_uses', benefit_use, '{"amount_cents":1200}', '{"amount_cents":1000}'
  );
  insert into inquiries (date, bureau, memo)
    values ('2026-01-01', 'experian', 'old')
    returning id into inquiry;
  perform edit_record_now('inquiries', inquiry, '{"memo":"new"}', '{"memo":"old"}');
  insert into ious (person_id, date, amount_cents, memo)
    values (person, '2026-01-01', 1000, 'old')
    returning id into debt;
  perform edit_record_now('ious', debt, '{"memo":"new"}', '{"memo":"old"}');
  insert into accounts (name, kind)
    values ('MCP fixture account', 'checking')
    returning id into account;
  insert into transactions (account_id, date, memo, amount_cents)
    values (account, '2026-01-01', 'Fixture', -10000)
    returning id into purchase;
  insert into followups (purchase_id, expected_cents, due_on, memo)
    values (purchase, 1000, '2026-02-01', 'old')
    returning id into followup;
  perform edit_record_now('followups', followup, '{"memo":"new"}', '{"memo":"old"}');
  assert(select memo = 'new' from inquiries where id = inquiry);
  assert(select memo = 'new' and person_id = person from ious where id = debt);
  assert(select memo = 'new' and purchase_id = purchase from followups where id = followup);
end
$$;
set request.jwt.claim.sub = '00000000-0000-4000-8000-000000000099';
do $$
begin
  begin
    perform edit_record_now(
      'people', (select id from people limit 1), '{"name":"bad"}', '{"name":"MCP renamed"}'
    );
    raise exception 'unauthorized edit accepted';
  exception
    when raise_exception then
      if sqlerrm = 'unauthorized edit accepted' then
        raise;
      end if;
  end;
end
$$;
rollback;
\echo MCP record edit tests passed

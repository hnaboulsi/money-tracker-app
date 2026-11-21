\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set constraints all immediate;
create function pg_temp.refuses(stmt text, msg text) returns void language plpgsql as $$
begin
 begin execute stmt; exception when others then
  if sqlerrm not like '%'||msg||'%' then raise exception 'expected "%", got "%"', msg, sqlerrm; end if;
  return;
 end;
 raise exception 'accepted: %', stmt;
end $$;
insert into accounts (id, name, kind, externally_paid)
  values
    ('e7000000-0000-4000-8000-0000000000a1', 'Links Checking', 'checking', false),
    ('e7000000-0000-4000-8000-0000000000a2', 'Links Travel Card', 'credit', false),
    ('e7000000-0000-4000-8000-0000000000a3', 'Links Paid by others', 'credit', true);
insert into transactions (id, account_id, date, amount_cents, memo, category, source, pending)
  values
    (
      'e7000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-0000000000a2', '2026-10-02',
      -1525, 'City Cab ride A', 'Travel:Rental Car & Taxi', 'simplefin', false
    ),
    (
      'e7000000-0000-4000-8000-000000000002', 'e7000000-0000-4000-8000-0000000000a2', '2026-10-12',
      -2135, 'City Cab ride B', 'Travel:Rental Car & Taxi', 'simplefin', false
    ),
    (
      'e7000000-0000-4000-8000-000000000003', 'e7000000-0000-4000-8000-0000000000a2', '2026-10-13',
      -2340, 'City Cab ride C', 'Travel:Rental Car & Taxi', 'simplefin', false
    ),
    (
      'e7000000-0000-4000-8000-000000000004', 'e7000000-0000-4000-8000-0000000000a1', '2026-10-20',
      120000, 'Payroll deposit', 'Personal Income:Paycheck', 'simplefin', false
    ),
    (
      'e7000000-0000-4000-8000-000000000005', 'e7000000-0000-4000-8000-0000000000a2', '2026-10-05',
      -5000, 'Work hotel', 'Travel:Hotels', 'simplefin', false
    ),
    (
      'e7000000-0000-4000-8000-000000000006', 'e7000000-0000-4000-8000-0000000000a1', '2026-10-08',
      2000, 'Employer expense payment', 'Travel:Hotels', 'simplefin', false
    ),
    (
      'e7000000-0000-4000-8000-000000000007', 'e7000000-0000-4000-8000-0000000000a2', '2026-10-06',
      -3000, 'Store', 'Shopping', 'simplefin', false
    ),
    (
      'e7000000-0000-4000-8000-000000000008', 'e7000000-0000-4000-8000-0000000000a2', '2026-10-07',
      1000, 'Store return', 'Shopping', 'simplefin', false
    ),
    (
      'e7000000-0000-4000-8000-000000000009', 'e7000000-0000-4000-8000-0000000000a2', '2026-10-14',
      -500, 'Pending ride', 'Travel:Rental Car & Taxi', 'simplefin', true
    ),
    (
      'e7000000-0000-4000-8000-000000000010', 'e7000000-0000-4000-8000-0000000000a3', '2026-10-03',
      -800, 'Paid by others', 'Travel:Rental Car & Taxi', 'simplefin', false
    ),
    (
      'e7000000-0000-4000-8000-000000000011', 'e7000000-0000-4000-8000-0000000000a1', '2026-10-16',
      500, 'Venmo', '', 'simplefin', false
    );
update transactions
  set refund_of = 'e7000000-0000-4000-8000-000000000005', refund_kind = 'reimbursement'
  where id = 'e7000000-0000-4000-8000-000000000006';
update transactions
  set refund_of = 'e7000000-0000-4000-8000-000000000007', refund_kind = 'refund'
  where id = 'e7000000-0000-4000-8000-000000000008';
insert into followups (id, purchase_id, expected_cents, due_on, refund_kind)
  values
    (
      'e7000000-0000-4000-8000-0000000000f1', 'e7000000-0000-4000-8000-000000000001', 1525,
      '2026-11-10', 'reimbursement'
    ),
    (
      'e7000000-0000-4000-8000-0000000000f2', 'e7000000-0000-4000-8000-000000000002', 2135,
      '2026-11-10', 'reimbursement'
    ),
    (
      'e7000000-0000-4000-8000-0000000000f3', 'e7000000-0000-4000-8000-000000000003', 2340,
      '2026-11-10', 'reimbursement'
    ),
    (
      'e7000000-0000-4000-8000-0000000000f5', 'e7000000-0000-4000-8000-000000000005', 2000,
      '2026-11-10', 'reimbursement'
    );

create temp view fixture_old as
  select md5(
    coalesce(
      (
        select string_agg(to_jsonb(s)::text, ',' order by s.entry_id)
        from spending_entries s
        where s.id in (
          'e7000000-0000-4000-8000-000000000005', 'e7000000-0000-4000-8000-000000000006',
          'e7000000-0000-4000-8000-000000000007', 'e7000000-0000-4000-8000-000000000008'
        )
      ),
      ''
    ) || coalesce((select string_agg(to_jsonb(f)::text, ',') from followup_status f where f.id = 'e7000000-0000-4000-8000-0000000000f5'),
      '')
  ) as h;
create temp view ride_net as
  select
    p.id,
    coalesce(
      (select sum(s.spent_cents) from spending_entries s where coalesce(s.refund_of, s.id) = p.id),
      0
    ) as net
  from transactions p
  where p.id in (
    'e7000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000002',
    'e7000000-0000-4000-8000-000000000003'
  );
create temp table before_old as select h from fixture_old;

do $$
declare
  r jsonb;
  dep constant text := 'e7000000-0000-4000-8000-000000000004';
begin
  assert(select spending_type from transactions where id = dep::uuid) = 'income';
  assert(select sum(net) from ride_net) = 6000, (select sum(net)::text from ride_net);
  assert(
    select sum(received_cents)
    from followup_status
    where id::text like 'e7000000-0000-4000-8000-0000000000f%'
      and purchase_id <> 'e7000000-0000-4000-8000-000000000005'
  ) = 0;

  -- refusals, each with its message
  perform pg_temp.refuses(
    format(
      'select edit_transactions_now(%L)',
      '[{"id":"e7000000-0000-4000-8000-000000000004","reimburses":[{"purchase_id":"e7000000-0000-4000-8000-000000000009","amount_cents":500}]}]'
    ),
    'Pending ride has not posted yet'
  );
  perform pg_temp.refuses(
    format(
      'select edit_transactions_now(%L)',
      '[{"id":"e7000000-0000-4000-8000-000000000004","reimburses":[{"purchase_id":"e7000000-0000-4000-8000-000000000010","amount_cents":800}]}]'
    ),
    'Someone else paid for'
  );
  perform pg_temp.refuses(
    format(
      'select edit_transactions_now(%L)',
      '[{"id":"e7000000-0000-4000-8000-000000000011","reimburses":[{"purchase_id":"e7000000-0000-4000-8000-000000000001","amount_cents":500}]}]'
    ),
    'Only a posted income deposit'
  );
  perform pg_temp.refuses(
    format(
      'select edit_transactions_now(%L)',
      '[{"id":"e7000000-0000-4000-8000-000000000004","reimburses":[{"purchase_id":"e7000000-0000-4000-8000-000000000005","amount_cents":4000}]}]'
    ),
    'paid back more than it cost'
  );
  perform pg_temp.refuses(
    format(
      'select edit_transactions_now(%L)',
      '[{"id":"e7000000-0000-4000-8000-000000000004","reimburses":[{"purchase_id":"e7000000-0000-4000-8000-000000000004","amount_cents":100}]}]'
    ),
    'Payroll deposit is not a purchase'
  );
  perform pg_temp.refuses(
    format(
      'select edit_transactions_now(%L)',
      '[{"id":"e7000000-0000-4000-8000-000000000011","reimburses":[{"purchase_id":"e7000000-0000-4000-8000-000000000001","amount_cents":0}]}]'
    ),
    'amount'
  );
  assert not exists(select 1 from reimbursement_links), 'a refused link was kept';

  -- the paycheck case
  r := edit_transactions_now(
    '[{"id":"e7000000-0000-4000-8000-000000000004","reimburses":[
   {"purchase_id":"e7000000-0000-4000-8000-000000000001","amount_cents":1525},
   {"purchase_id":"e7000000-0000-4000-8000-000000000002","amount_cents":2135},
   {"purchase_id":"e7000000-0000-4000-8000-000000000003","amount_cents":2340}]}]'
  );
  assert(select count(*) from reimbursement_links where deposit_id = dep::uuid) = 3;
  assert not exists(select 1 from ride_net where net <> 0),
    (select string_agg(id || '=' || net, ', ') from ride_net);
  assert(
    select count(*)
    from followup_status
    where purchase_id in (
      'e7000000-0000-4000-8000-000000000001', 'e7000000-0000-4000-8000-000000000002',
      'e7000000-0000-4000-8000-000000000003'
    )
      and received_cents = expected_cents
  ) = 3;
  assert(select h from fixture_old) = (select h from before_old), 'existing refund_of rows changed';
  assert(select amount_cents from transactions where id = dep::uuid) = 120000,
    'deposit amount rewritten';
  assert not exists(select 1 from spending_entries where id = dep::uuid and refund_of is null),
    'deposit counted as spending';

  -- the deposit can't drop below its links, stop being income, or be reused
  perform pg_temp.refuses(
    'update transactions set amount_cents=5000 where id=''e7000000-0000-4000-8000-000000000004''',
    'Reimbursements add up to more than the deposit'
  );
  perform pg_temp.refuses(
    'update transactions set spending_type=''expense'' where id=''e7000000-0000-4000-8000-000000000004''',
    'Only a posted income deposit'
  );
  perform pg_temp.refuses(
    'update transactions set refund_of=''e7000000-0000-4000-8000-000000000007'', refund_kind=''refund'' where id=''e7000000-0000-4000-8000-000000000004''',
    'Only a posted income deposit'
  );
  perform pg_temp.refuses(
    'update transactions set refund_of=''e7000000-0000-4000-8000-000000000001'', refund_kind=''reimbursement'' where id=''e7000000-0000-4000-8000-000000000011''',
    'paid back more than it cost'
  );
  perform pg_temp.refuses(
    'select unlink_followup_receipt(''e7000000-0000-4000-8000-0000000000f1'',''e7000000-0000-4000-8000-000000000004'')',
    'edit_transactions'
  );
  perform pg_temp.refuses(
    'delete from transactions where id=''e7000000-0000-4000-8000-000000000004''',
    'reimbursement_links'
  );

  -- undo removes the links; undo of the undo restores them
  assert undo_logged_change((r ->> 'log')::uuid) = 1;
  assert not exists(select 1 from reimbursement_links where deposit_id = dep::uuid),
    'undo left links';
  assert(select sum(net) from ride_net) = 6000;
  assert undo_logged_change(
    (select id from change_log where tool = 'undo_change' and args ->> 'undid' = r ->> 'log')
  ) = 1;
  assert(select count(*) from reimbursement_links where deposit_id = dep::uuid) = 3,
    'redo lost links';

  -- [] clears; a link-only change and a combined change both work
  perform edit_transactions_now('[{"id":"e7000000-0000-4000-8000-000000000004","reimburses":[]}]');
  assert not exists(select 1 from reimbursement_links where deposit_id = dep::uuid);
  perform edit_transactions_now(
    '[{"id":"e7000000-0000-4000-8000-000000000004","note":"October paycheck","reimburses":[{"purchase_id":"e7000000-0000-4000-8000-000000000001","amount_cents":1525}]}]'
  );
  assert(select note from transactions where id = dep::uuid) = 'October paycheck';
  assert(select count(*) from reimbursement_links where deposit_id = dep::uuid) = 1;
  assert(select h from fixture_old) = (select h from before_old), 'existing refund_of rows changed';

  -- a fully reimbursed purchase can't gain an IOU, a reimbursed one can't move to an externally paid account, and its merchant refund imports unlinked
  insert into people (id, name) values ('e7000000-0000-4000-8000-0000000000b1', 'Links Maya');
  perform pg_temp.refuses(
    'insert into ious(person_id,amount_cents,date,transaction_id) values(''e7000000-0000-4000-8000-0000000000b1'',500,''2026-10-03'',''e7000000-0000-4000-8000-000000000001'')',
    '$15.25 money back plus $5.00 owed or repaid by others'
  );
  perform pg_temp.refuses(
    'update accounts set externally_paid=true where id=''e7000000-0000-4000-8000-0000000000a2''',
    'paid back through a reimbursement'
  );
  insert into transactions (id, account_id, date, amount_cents, memo, source, pending)
    values (
      'e7000000-0000-4000-8000-000000000012', 'e7000000-0000-4000-8000-0000000000a2', '2026-10-13',
      1525, 'City Cab refund', 'simplefin', false
    );
  assert(
    select refund_of from transactions where id = 'e7000000-0000-4000-8000-000000000012'
  ) is null,
    'autolink linked a reimbursed purchase';
end
$$;
rollback;

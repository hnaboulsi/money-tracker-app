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
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e8000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.link_sql(purchase int, cents bigint) returns text language sql as $$
 select format('select edit_transactions_now(%L)', jsonb_build_array(jsonb_build_object('id',pg_temp.u(2),'reimburses',
  case when cents=0 then '[]' else jsonb_build_array(jsonb_build_object('purchase_id',pg_temp.u(purchase),'amount_cents',cents)) end)))
$$;
create function pg_temp.link(purchase int, cents bigint) returns void language plpgsql as $$ begin execute pg_temp.link_sql(purchase,cents); end $$;
create function pg_temp.net(purchase int) returns bigint language sql as $$
 select coalesce(sum(spent_cents),0)::bigint from spending_entries where coalesce(refund_of,id)=pg_temp.u(purchase)
$$;
create function pg_temp.income() returns bigint language sql as $$
 select amount_cents-coalesce((select sum(amount_cents) from reimbursement_links where deposit_id=t.id),0)::bigint from transactions t where id=pg_temp.u(2) and spending_type='income'
$$;
create function pg_temp.owes(person int) returns bigint language sql as $$ select balance_cents::bigint from person_balances where id=pg_temp.u(person) $$;

insert into accounts (id, name, kind, externally_paid)
  values
    (pg_temp.u(91), 'Share Checking', 'checking', false),
    (pg_temp.u(92), 'Share Card', 'credit', false),
    (pg_temp.u(93), 'Share Paid by others', 'credit', true);
insert into people (id, name) values (pg_temp.u(81), 'Share Nina'), (pg_temp.u(82), 'Share Owen');
insert into transactions (id, account_id, date, amount_cents, memo, category, source, pending)
  values
    (pg_temp.u(1), pg_temp.u(92), '2026-09-08', -3000, 'Meal kit', 'Groceries', 'simplefin', false),
    (
      pg_temp.u(2), pg_temp.u(91), '2026-09-22', 25000, 'Rebate deposit', 'Personal Income:Other',
      'simplefin', false
    ),
    (pg_temp.u(3), pg_temp.u(91), '2026-09-25', 1500, 'Zelle from Nina', '', 'simplefin', false),
    (
      pg_temp.u(4), pg_temp.u(92), '2026-09-08', -900, 'Pending charge', 'Shopping', 'simplefin',
      true
    ),
    (
      pg_temp.u(5), pg_temp.u(93), '2026-09-08', -900, 'Paid by others', 'Shopping', 'simplefin',
      false
    ),
    (
      pg_temp.u(6), pg_temp.u(92), '2026-09-24', -900, 'Later charge', 'Shopping', 'simplefin',
      false
    ),
    (
      pg_temp.u(7), pg_temp.u(92), '2026-09-08', -900, 'Card transfer', 'Transfer', 'simplefin',
      false
    ),
    (
      pg_temp.u(8), pg_temp.u(92), '2026-09-09', 500, 'Store return', 'Groceries', 'simplefin',
      false
    );
insert into ious (id, person_id, amount_cents, date, transaction_id)
  values
    (pg_temp.u(71), pg_temp.u(81), 1500, '2026-09-08', pg_temp.u(1)),
    (pg_temp.u(75), pg_temp.u(81), 400, '2026-09-08', pg_temp.u(5));

do $$
declare
  arch uuid;
  log uuid;
  owed_before bigint := pg_temp.owes(81);
  status_before jsonb := (
    select jsonb_agg(to_jsonb(s)) from iou_status s where purchase_id = pg_temp.u(1)
  );
begin
  -- $235 income, $15 money back, and a separate $15 IOU
  perform pg_temp.link(1, 1500);
  assert pg_temp.income() = 23500, pg_temp.income()::text;
  assert pg_temp.net(1) = 1500, pg_temp.net(1)::text;
  assert pg_temp.owes(81) = owed_before, 'linking changed what Nina owes';
  assert(
    select jsonb_agg(to_jsonb(s)) from iou_status s where purchase_id = pg_temp.u(1)
  ) = status_before,
    'linking changed the IOU status';

  -- the cap holds from every side while the share is still open
  perform pg_temp.refuses(
    pg_temp.link_sql(1, 1501),
    'Meal kit cost $30.00, but $15.01 money back plus $15.00 owed or repaid by others is $30.01'
  );
  perform pg_temp.refuses(
    'update ious set amount_cents=1501 where id=pg_temp.u(71)',
    '$15.00 money back plus $15.01 owed or repaid by others'
  );
  perform pg_temp.refuses(
    'insert into ious(person_id,amount_cents,date,transaction_id) values(pg_temp.u(82),1,''2026-09-09'',pg_temp.u(1))',
    '$15.00 money back plus $15.01 owed or repaid by others'
  );
  perform pg_temp.refuses(
    'update transactions set amount_cents=-2999 where id=pg_temp.u(1)', 'cost $29.99'
  );
  perform pg_temp.refuses(
    'update transactions set refund_of=pg_temp.u(1), refund_kind=''refund'' where id=pg_temp.u(8)',
    '$20.00 money back plus $15.00'
  );
  perform pg_temp.refuses(
    'update transactions set refund_of=pg_temp.u(1), refund_kind=''credit'' where id=pg_temp.u(8)',
    '$20.00 money back plus $15.00'
  );
  perform pg_temp.refuses('delete from transactions where id=pg_temp.u(2)', 'reimbursement_links');

  -- shares can be re-split when the total stays the same, and a pledge is not a debt
  set constraints reimbursement_iou_check deferred;
  insert into ious (id, person_id, amount_cents, date, transaction_id)
    values (pg_temp.u(72), pg_temp.u(82), 500, '2026-09-08', pg_temp.u(1));
  update ious set amount_cents = 1000 where id = pg_temp.u(71);
  set constraints reimbursement_iou_check immediate;
  delete from ious where id = pg_temp.u(72);
  update ious set amount_cents = 1500 where id = pg_temp.u(71);
  insert into ious (id, person_id, amount_cents, date, transaction_id, pledge)
    values (pg_temp.u(73), pg_temp.u(82), 500, '2026-09-08', pg_temp.u(1), true);
  delete from ious where id = pg_temp.u(73);

  -- Nina pays: net 0, and the repaid share still uses up its half of the price
  insert into ious (id, person_id, amount_cents, date, transaction_id, payment_id)
    values (pg_temp.u(74), pg_temp.u(81), -1500, '2026-09-25', pg_temp.u(1), pg_temp.u(3));
  assert pg_temp.net(1) = 0, pg_temp.net(1)::text;
  assert pg_temp.owes(81) = owed_before - 1500;
  assert pg_temp.income() = 23500;
  perform pg_temp.refuses(pg_temp.link_sql(1, 1501), '$15.00 owed or repaid by others');

  -- unlink, relink, undo
  perform pg_temp.link(1, 0);
  assert pg_temp.net(1) = 1500 and pg_temp.income() = 25000;
  log := (
    edit_transactions_now(
      jsonb_build_array(
        jsonb_build_object(
          'id', pg_temp.u(2),
          'reimburses',
            jsonb_build_array(jsonb_build_object('purchase_id', pg_temp.u(1), 'amount_cents', 1500))
        )
      )
    ) ->> 'log'
  )::uuid;
  assert pg_temp.net(1) = 0 and pg_temp.income() = 23500;
  perform undo_logged_change(log);
  assert pg_temp.net(1) = 1500 and pg_temp.income() = 25000;
  perform pg_temp.link(1, 1500);

  -- delete and restore the repayment, then the IOU
  delete from ious where id = pg_temp.u(74);
  assert pg_temp.net(1) = 1500 and pg_temp.owes(81) = owed_before;
  perform restore_archived(
    (select id from archive where table_name = 'ious' and row ->> 'id' = pg_temp.u(74)::text)
  );
  assert pg_temp.net(1) = 0;
  delete from ious where id = pg_temp.u(74);
  delete from ious where id = pg_temp.u(71);
  arch := (
    select id
    from archive
    where table_name = 'ious' and row ->> 'id' = pg_temp.u(71)::text
    order by archived_at desc
    limit 1
  );
  perform pg_temp.link(1, 3000);
  assert pg_temp.net(1) = 0 and pg_temp.income() = 22000;
  perform pg_temp.refuses(
    format('select restore_archived(%L)', arch),
    '$30.00 money back plus $15.00 owed or repaid by others is $45.00'
  );
  perform pg_temp.link(1, 1500);
  perform restore_archived(arch);
  assert pg_temp.net(1) = 1500 and pg_temp.owes(81) = owed_before;

  -- delete and restore the deposit
  perform pg_temp.link(1, 0);
  delete from transactions where id = pg_temp.u(2);
  assert pg_temp.net(1) = 3000;
  perform restore_archived(
    (select id from archive where table_name = 'transactions' and row ->> 'id' = pg_temp.u(2)::text)
  );
  assert pg_temp.net(1) = 3000 and pg_temp.income() = 25000;

  -- money back first, IOU second; a cash repayment works too
  delete from ious where id = pg_temp.u(71);
  perform pg_temp.link(1, 1500);
  perform pg_temp.refuses(
    'insert into ious(person_id,amount_cents,date,transaction_id) values(pg_temp.u(81),1501,''2026-09-08'',pg_temp.u(1))',
    '$15.01 owed or repaid by others'
  );
  insert into ious (id, person_id, amount_cents, date, transaction_id)
    values (pg_temp.u(76), pg_temp.u(81), 1500, '2026-09-08', pg_temp.u(1));
  assert pg_temp.net(1) = 1500;
  insert into ious (id, person_id, amount_cents, date, transaction_id, cash)
    values (pg_temp.u(77), pg_temp.u(81), -1500, '2026-09-09', pg_temp.u(1), true);
  assert pg_temp.net(1) = 0;
  delete from ious where id = pg_temp.u(77);

  -- a forgiven share is no longer owed, so money back may cover it; un-forgiving is checked
  perform settle_person(pg_temp.u(81), '2026-09-10', purchases => array[pg_temp.u(1)]);
  perform pg_temp.link(1, 3000);
  assert pg_temp.net(1) = 0;
  perform pg_temp.refuses(
    'delete from ious where transaction_id=pg_temp.u(1) and amount_cents<0',
    '$15.00 owed or repaid by others'
  );
  perform pg_temp.link(1, 0);

  -- each refusal says what is wrong
  perform pg_temp.refuses(pg_temp.link_sql(3, 100), 'Zelle from Nina is not a purchase');
  perform pg_temp.refuses(pg_temp.link_sql(4, 100), 'Pending charge has not posted yet');
  perform pg_temp.refuses(pg_temp.link_sql(5, 100), 'Someone else paid for Paid by others');
  perform pg_temp.refuses(pg_temp.link_sql(6, 100), 'Later charge is dated after the deposit');
  perform pg_temp.refuses(pg_temp.link_sql(7, 100), 'Card transfer does not count as spending');

  -- owing someone for the purchase, or using it to settle up, still blocks a link in either order
  delete from ious where transaction_id = pg_temp.u(1);
  insert into ious (id, person_id, amount_cents, date, transaction_id)
    values (pg_temp.u(78), pg_temp.u(82), -500, '2026-09-08', pg_temp.u(1));
  perform pg_temp.refuses(pg_temp.link_sql(1, 500), 'You owe someone for Meal kit');
  delete from ious where id = pg_temp.u(78);
  perform pg_temp.link(1, 500);
  perform pg_temp.refuses(
    'insert into ious(person_id,amount_cents,date,transaction_id) values(pg_temp.u(82),-500,''2026-09-08'',pg_temp.u(1))',
    'You owe someone for Meal kit'
  );
  perform pg_temp.refuses(
    'insert into ious(person_id,amount_cents,date,transaction_id,is_settlement) values(pg_temp.u(82),500,''2026-09-08'',pg_temp.u(1),true)',
    'Meal kit is a payment that settles up with someone'
  );
end
$$;
rollback;

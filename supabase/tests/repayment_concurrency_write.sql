\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into ious (person_id, transaction_id, payment_id, amount_cents, date)
  values (
    'f3000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001',
    'f2000000-0000-4000-8000-000000000002', -7500, '2026-10-02'
  );
select pg_sleep(0.2);
commit;

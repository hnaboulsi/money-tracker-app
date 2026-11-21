begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into credit_uses (credit_id, date, amount_cents)
  values ('ac000000-0000-4000-8000-000000000003', '2026-10-31', 7500);
select pg_sleep(0.3);
commit;

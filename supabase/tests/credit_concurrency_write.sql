begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into travel_credit_uses (credit_id, amount_cents)
  values ('ac000000-0000-4000-8000-000000000001', 7500);
select pg_sleep(0.3);
commit;

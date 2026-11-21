begin;
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
select set_trip_transactions('ae000000-0000-4000-8000-000000000003',array[:'add'::uuid],array['20000000-0000-0000-0000-000000000001'::uuid]);
select pg_sleep(0.3);
commit;

begin;
set role authenticated;
set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
select log_and_apply('apply_wallet_change','save_travel_credit',jsonb_build_object('id',:'credit',:'field',:'value'), 'Concurrent edit', '{"memo":"","expires_on":null}'::jsonb);
select pg_sleep(0.3);
commit;

begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select set_transaction_splits(
  'a5000000-0000-4000-8000-000000000002',
  '[{"category":"Food","amount_cents":6000},{"category":"Home","amount_cents":4000}]', '[]', -10000
);
select pg_sleep(0.5);
commit;

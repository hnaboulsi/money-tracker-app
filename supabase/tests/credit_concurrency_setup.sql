insert into travel_credits (id, issuer, kind, amount_cents)
  values ('ac000000-0000-4000-8000-000000000001', 'Concurrent test', 'other', 10000);
insert into cards (id, name) values ('ac000000-0000-4000-8000-000000000002', 'Concurrent benefits');
insert into card_credits (id, card_id, name, amount_cents, period)
  values (
    'ac000000-0000-4000-8000-000000000003', 'ac000000-0000-4000-8000-000000000002', 'Annual', 10000,
    'annual'
  );

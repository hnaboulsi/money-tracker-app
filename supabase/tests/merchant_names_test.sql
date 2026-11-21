\set ON_ERROR_STOP on
begin;

-- bank noise comes off; plain names, mixed-case text and real words stay as they are
do $$
declare
  c record;
begin
  for c in
    select *
    from (
      values ('TARGET1000234567890MINNEAPOLIS MN', 'Target'),
      ('Target10002345678901234567890 MN', 'Target'),
      ('Boxoffice b1234567-cd8e-', 'Boxoffice b1234567-cd8e'),
      ('AplPay HARBOR CAFE Baltimore MD XXXX--X1234', 'Harbor Cafe'),
      ('AplPay Z-MARKET 1042BALTIMORE MD XXXX--X1234', 'Z-Market'),
      ('BREWLY NEW HOPE New Hope PA XXXX5678', 'Brewly New Hope'),
      ('MOBILE PAYMENT - THANK YOU XXXX--X1234', 'Mobile Payment - Thank You'),
      ('STUDY ORDER NORTH HAVEN CT XXXX--X1234', 'Study Order North Haven'),
      ('ACE PARKING XX1234-WNORTH HAVEN CT XXXX--X1234', 'Ace Parking'),
      ('NORTE S.L - 1234', 'Norte S.L'),
      ('ALDI 1001 2345678 - 1234', 'Aldi'),
      ('TRADER JOE S #042', 'Trader Joe''s'),
      ('MAC DONALD S 1234567 - 1234', 'Mac Donald''s'),
      ('PAYPAL *STREAMCO *MUSICBOX S', 'Streamco Musicbox S'),
      ('SQ *BAKERY #10203 RIVERTON', 'Bakery Riverton'),
      ('DD *DOORDASH NOODLEBAR', 'Doordash Noodlebar'),
      ('TRANSFER FUNDS FROM FIRST BANK - ...123', 'Transfer Funds From First Bank'),
      ('9 MAPLES LAKESIDE NEW HOPE PA 03/14', '9 Maples Lakeside New Hope PA'),
      ('PAYPAL TRANSFER PPD ID: EXAMPLEID12', 'Paypal Transfer'),
      ('VANGUARD S&P 500 INDEX', 'Vanguard S&P 500 Index'),
      ('CVS', 'CVS'),
      ('US POST', 'US Post'),
      ('MCDONALD''S', 'Mcdonald''s'),
      ('EXAMPLE.AI SUBSCRIPTION', 'Example.ai Subscription'),
      ('Trader Joe''s', 'Trader Joe''s'),
      ('Amazon', 'Amazon'),
      ('ACME *Acme Plus', 'ACME *Acme Plus'),
      (
        'deposit of $250 into Harbor Brokerage account ending in 1234',
        'deposit of $250 into Harbor Brokerage account ending in 1234'
      ),
      ('XXXX1000', 'XXXX1000'),
      ('', '')
    ) v(raw, want)
  loop
    assert clean_merchant(c.raw) = c.want,
      format('clean_merchant(%L) = %L, want %L', c.raw, clean_merchant(c.raw), c.want);
  end loop;
end
$$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('3c000000-0000-4000-8000-000000000001', 'Merchant names', 'credit');

-- stored names stay the statement text; display_name is the clean display name, unless the owner renamed it or typed it
insert into transactions (id, account_id, date, amount_cents, memo, description, source)
  values
    (
      '3d000000-0000-4000-8000-000000000001', '3c000000-0000-4000-8000-000000000001', '2026-10-01',
      -100, 'TRADER JOE S #042', 'TRADER JOE S #042', 'simplefin'
    ),
    (
      '3d000000-0000-4000-8000-000000000002', '3c000000-0000-4000-8000-000000000001', '2026-10-01',
      -100, 'TJ''s Riverton', 'TRADER JOE S #042', 'simplefin'
    ),
    (
      '3d000000-0000-4000-8000-000000000003', '3c000000-0000-4000-8000-000000000001', '2026-10-01',
      -100, 'Farmers market', null, 'manual'
    );
do $$
begin
  assert(
    select memo from transactions where id = '3d000000-0000-4000-8000-000000000001'
  ) = 'TRADER JOE S #042',
    'bank insert must keep the statement name';
  assert(
    select display_name from transactions where id = '3d000000-0000-4000-8000-000000000001'
  ) = 'Trader Joe''s';
  assert(
    select display_name from transactions where id = '3d000000-0000-4000-8000-000000000002'
  ) = 'TJ''s Riverton',
    'a rename wins';
  assert(
    select display_name from transactions where id = '3d000000-0000-4000-8000-000000000003'
  ) = 'Farmers market',
    'a typed entry shows what was typed';
  assert(
    select display_name
    from uncategorized_transactions
    where id = '3d000000-0000-4000-8000-000000000001'
  ) = 'Trader Joe''s',
    'views carry the display name';
  assert(
    select display_name from spending_entries where id = '3d000000-0000-4000-8000-000000000001'
  ) = 'Trader Joe''s';
  assert not exists(select 1 from pg_trigger where tgname = 'clean_bank_memo'),
    'nothing rewrites stored names';
end
$$;
rollback;
\echo merchant name tests passed

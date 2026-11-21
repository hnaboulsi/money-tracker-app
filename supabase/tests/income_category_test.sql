\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('a9000000-0000-4000-8000-000000000001', 'Income evidence test', 'checking');

-- two earlier paychecks the owner explicitly classified as Income, and two refunds categorized on Automatic
insert into transactions (
  account_id, date, amount_cents, memo, description, category, source, source_id, spending_type
)
  values
    (
      'a9000000-0000-4000-8000-000000000001', '2026-09-01', 500000, 'Payroll', 'ACME PAYROLL',
      'Salary', 'simplefin', 'inc-1', 'income'
    ),
    (
      'a9000000-0000-4000-8000-000000000001', '2026-09-15', 500000, 'Payroll', 'ACME PAYROLL',
      'Salary', 'simplefin', 'inc-2', 'income'
    ),
    (
      'a9000000-0000-4000-8000-000000000001', '2026-09-02', 1500, 'Store refund', 'SHOP REFUND',
      'Shopping', 'simplefin', 'ref-1', 'auto'
    ),
    (
      'a9000000-0000-4000-8000-000000000001', '2026-09-03', 1500, 'Store refund', 'SHOP REFUND',
      'Shopping', 'simplefin', 'ref-2', 'auto'
    );
insert into transactions (id, account_id, date, amount_cents, memo, description, source, source_id)
  values
    (
      'a9100000-0000-4000-8000-000000000001', 'a9000000-0000-4000-8000-000000000001', '2026-10-01',
      500000, 'ACME PAYROLL', 'ACME PAYROLL', 'simplefin', 'inc-3'
    ),
    (
      'a9100000-0000-4000-8000-000000000002', 'a9000000-0000-4000-8000-000000000001', '2026-10-02',
      2500, 'Bonus', 'BONUS DEPOSIT', 'simplefin', 'inc-4'
    ),
    (
      'a9100000-0000-4000-8000-000000000003', 'a9000000-0000-4000-8000-000000000001', '2026-10-03',
      1500, 'Store refund', 'SHOP REFUND', 'simplefin', 'ref-3'
    );
do $$
begin
  assert(
    select category is null from transactions where id = 'a9100000-0000-4000-8000-000000000001'
  ),
    'a recurring paycheck must not copy a category from income-typed history';
  assert not exists(
    select 1 from spending_entries where id = 'a9100000-0000-4000-8000-000000000001'
  ),
    'an unclassified paycheck must never reduce spending';
  assert(
    select category is null from transactions where id = 'a9100000-0000-4000-8000-000000000002'
  ),
    'unknown incoming money stays uncategorized';
  assert(
    select category = 'Shopping' from transactions where id = 'a9100000-0000-4000-8000-000000000003'
  ),
    'ordinary statement-text matching still works for non-income history';
end
$$;
rollback;
\echo income category evidence tests passed

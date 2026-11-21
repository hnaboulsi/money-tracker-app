\set ON_ERROR_STOP on
do $$
begin
  assert(
    select proconfig is null
    from pg_proc
    where oid = 'public.non_spending_category(text)'::regprocedure
  ),
    'non_spending_category must have no SET clause so Postgres can inline it into spending_entries';
  assert public.non_spending_category(' Transfer:Card ')
    and public.non_spending_category('payments')
    and not public.non_spending_category('Food')
    and not public.non_spending_category(null), 'non_spending_category classification changed';
end
$$;

\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select undo_logged_change(
  (
    select id
    from change_log
    where tool = 'edit_transactions'
      and args -> 'changes' @> '[{"id":"bd000000-0000-4000-8000-000000000002"}]'
  )
);
commit;

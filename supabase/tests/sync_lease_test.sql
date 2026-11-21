\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
begin
  assert(select outcome from begin_sync_attempt(a, 'automatic', null)) = 'running';
  assert(select outcome from begin_sync_attempt(b, 'automatic', null)) = 'busy';
  perform release_sync_lease(b);
  perform assert_sync_lease(a);
  update sync_lease set expires_at = now() - interval '1 minute';
  b := gen_random_uuid();
  assert(select outcome from begin_sync_attempt(b, 'automatic', null)) = 'running';
  perform release_sync_lease(a);
  perform assert_sync_lease(b);
  perform release_sync_lease(b);
  begin
    perform assert_sync_lease(b);
    raise exception 'released lease accepted';
  exception
    when raise_exception then
      assert sqlerrm like 'Sync lease expired%';
  end;
end
$$;
reset role;
set role mcp_reader;
do $$
begin
  assert not has_table_privilege(current_user, 'sync_lease', 'SELECT');
  assert not has_function_privilege(current_user, 'begin_sync_attempt(uuid,text,uuid)', 'EXECUTE');
end
$$;
rollback;
\echo 'sync lease tests passed'

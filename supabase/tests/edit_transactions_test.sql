\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into accounts (id, name, kind)
  values ('3a000000-0000-4000-8000-000000000001', 'Edit tool', 'credit');
insert into transactions (id, account_id, date, amount_cents, memo, source, tags)
  values
    (
      '3b000000-0000-4000-8000-000000000001', '3a000000-0000-4000-8000-000000000001', '2026-10-01',
      -1000, 'Wal-Mart', 'simplefin', '{Work}'
    ),
    (
      '3b000000-0000-4000-8000-000000000002', '3a000000-0000-4000-8000-000000000001', '2026-10-03',
      400, 'Wal-Mart refund', 'simplefin', '{}'
    );
do $$
declare
  r jsonb;
begin
  -- the editable note and tags change; merchant is untouched
  r := edit_transactions_now(
    '[{"id":"3b000000-0000-4000-8000-000000000001","note":"Order 123","add_tags":["travel","WORK"],"remove_tags":["work"]}]'
  );
  assert(
    select memo from transactions where id = '3b000000-0000-4000-8000-000000000001'
  ) = 'Wal-Mart',
    'merchant changed';
  assert(
    select note = 'Order 123' from transactions where id = '3b000000-0000-4000-8000-000000000001'
  );
  assert(
    select tags from transactions where id = '3b000000-0000-4000-8000-000000000001'
  ) = array['travel'],
    (select tags::text from transactions where id = '3b000000-0000-4000-8000-000000000001');

  -- inserting a matching refund auto-links it; unlinking clears both fields
  perform edit_transactions_now('[{"id":"3b000000-0000-4000-8000-000000000002","refund_of":null}]');
  assert(
    select refund_of is null and refund_kind is null
    from transactions
    where id = '3b000000-0000-4000-8000-000000000002'
  ),
    'unlink failed';

  -- link the refund to the purchase; the kind defaults to refund
  r := edit_transactions_now(
    '[{"id":"3b000000-0000-4000-8000-000000000002","refund_of":"3b000000-0000-4000-8000-000000000001"}]'
  );
  assert(
    select refund_of::text || '|' || refund_kind
    from transactions
    where id = '3b000000-0000-4000-8000-000000000002'
  ) = '3b000000-0000-4000-8000-000000000001|refund';

  -- undo restores the link fields
  assert undo_logged_change((r ->> 'log')::uuid) = 1;
  assert(
    select refund_of is null and refund_kind is null
    from transactions
    where id = '3b000000-0000-4000-8000-000000000002'
  ),
    'link not undone';

  -- wrong-direction links are refused
  begin
    perform edit_transactions_now(
      '[{"id":"3b000000-0000-4000-8000-000000000001","refund_of":"3b000000-0000-4000-8000-000000000002"}]'
    );
    raise exception 'purchase linked as refund';
  exception
    when raise_exception then
      if sqlerrm = 'purchase linked as refund' then
        raise;
      end if;
  end;
  begin
    perform edit_transactions_now(
      '[{"id":"3b000000-0000-4000-8000-000000000002","refund_of":"3b000000-0000-4000-8000-000000000002"}]'
    );
    raise exception 'self link accepted';
  exception
    when raise_exception then
      if sqlerrm = 'self link accepted' then
        raise;
      end if;
  end;

  -- category, type, date, amount and an explicit rename
  perform edit_transactions_now(
    '[{"id":"3b000000-0000-4000-8000-000000000001","category":"Food","spending_type":"expense","date":"2026-10-02","amount_cents":-1200,"memo":"Walmart"}]'
  );
  assert(
    select memo || '|' || category || '|' || spending_type || '|' || date || '|' || amount_cents
    from transactions
    where id = '3b000000-0000-4000-8000-000000000001'
  ) = 'Walmart|Food|expense|2026-10-02|-1200';

  -- replacing tags with an empty list clears them; bad tags are refused
  perform edit_transactions_now('[{"id":"3b000000-0000-4000-8000-000000000001","tags":[]}]');
  assert(
    select cardinality(tags) from transactions where id = '3b000000-0000-4000-8000-000000000001'
  ) = 0;
  begin
    perform edit_transactions_now(
      '[{"id":"3b000000-0000-4000-8000-000000000001","add_tags":[" "]}]'
    );
    raise exception 'blank tag accepted';
  exception
    when raise_exception then
      if sqlerrm = 'blank tag accepted' then
        raise;
      end if;
  end;
end
$$;
rollback;

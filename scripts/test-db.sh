#!/bin/bash
# Loads the schema into a throwaway Postgres 17 cluster and runs the SQL tests.
set -euo pipefail
export LC_ALL=${LC_ALL:-en_US.UTF-8} # Postgres refuses to start on macOS without a valid locale
PG=${PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}
DIR=$(mktemp -d)
cleanup() {
  "$PG/pg_ctl" -D "$DIR" stop -m fast >/dev/null 2>&1 || true
  rm -rf "$DIR"
}
trap cleanup EXIT

"$PG/initdb" -D "$DIR" -U postgres -A trust >/dev/null
"$PG/pg_ctl" -D "$DIR" -o "-p 54329 -k $DIR -c listen_addresses=''" -l "$DIR/log" start >/dev/null ||
  { cat "$DIR/log"; exit 1; }
run() { "$PG/psql" -h "$DIR" -p 54329 -U postgres -q -v ON_ERROR_STOP=1 "$@"; }
check() { run -c "do \$\$ begin assert $1; end \$\$;"; }

cd "$(dirname "$0")/../supabase"
run -f tests/supabase_stub.sql
for file in migrations/*.sql; do run -f "$file"; done

tests() {
  for name in "$@"; do run -f "tests/${name}_test.sql"; done
}

# Runs one script in two sessions at once and requires a given number of them to succeed.
# Usage: race <expected successes> <script> [psql options for a] -- [psql options for b]
race() {
  local expected=$1 script=tests/$2_concurrency_write.sql succeeded=0 a b
  shift 2
  local first=() second=()
  while [ $# -gt 0 ] && [ "$1" != -- ]; do first+=("$1"); shift; done
  if [ $# -gt 0 ]; then shift; second=("$@"); fi
  run ${first[@]+"${first[@]}"} -f "$script" >"$DIR/a" 2>&1 & a=$!
  run ${second[@]+"${second[@]}"} -f "$script" >"$DIR/b" 2>&1 & b=$!
  if wait "$a"; then succeeded=$((succeeded + 1)); fi
  if wait "$b"; then succeeded=$((succeeded + 1)); fi
  if [ "$succeeded" != "$expected" ]; then
    echo "$script: $succeeded of 2 sessions succeeded, expected $expected"
    cat "$DIR/a" "$DIR/b"
    exit 1
  fi
}

# Later files reuse rows from earlier ones, so the order matters.
tests schema review metadata followup_receipts payments card_payment_autolink statement_balance_corrections \
  record_changes subscriptions tracker bulk undo

# Two undo calls for one change: the second must be refused.
run -f tests/undo_concurrency_setup.sql
race 1 undo
check "(select category = 'Food' from transactions where id = 'bd000000-0000-4000-8000-000000000002')"

tests uncategorized log_apply over_refund split_spending edit_transactions iou people_repayments \
  transaction_attention link_integrity sync_lease sync_reliability archive_protection \
  category_splits reimbursement_links reimbursement_iou spending_speed settle_repayment \
  settle_targeted review_changes income_category personal_spending

# Two $75 repayments from one $100 payment: only one fits.
run -f tests/repayment_concurrency_setup.sql
race 1 repayment
check "(select -sum(amount_cents) = 7500 from ious where payment_id = 'f2000000-0000-4000-8000-000000000002')"

# Two editors replace the same split: only one can win.
run -f tests/category_split_concurrency_setup.sql
race 1 category_split
check "(select count(*) = 2 and sum(amount_cents) = 10000 from transaction_allocations
  where transaction_id = 'a5000000-0000-4000-8000-000000000002')"

tests merchant_names travel_credits wallet_trips credit_limits credit_expiry_status

# Two uses of one credit or benefit that together exceed what is left.
run -f tests/credit_concurrency_setup.sql
race 1 credit
race 1 benefit
check "(select remaining_cents = 2500 from travel_credit_status where id = 'ac000000-0000-4000-8000-000000000001')"
check "(select sum(amount_cents) = 7500 from credit_uses where credit_id = 'ac000000-0000-4000-8000-000000000003')"

tests mcp_record_edits avoidable_premium credit_edit_conflicts

# Two edits of one credit: the same field conflicts, different fields merge.
same=ae000000-0000-4000-8000-000000000001
other=ae000000-0000-4000-8000-000000000002
race 1 credit_edit -v credit=$same -v field=memo -v value=first \
  -- -v credit=$same -v field=memo -v value=second
race 2 credit_edit -v credit=$other -v field=memo -v value=first \
  -- -v credit=$other -v field=expires_on -v value=2028-01-01
check "(select memo = 'first' and expires_on = '2028-01-01' from travel_credits where id = '$other')"

# Two charges linked to one trip at once: both must stay.
race 2 trip_link -v add=20000000-0000-0000-0000-000000000002 \
  -- -v add=20000000-0000-0000-0000-000000000003
check "(select cardinality(transaction_ids) = 2
  and not ('20000000-0000-0000-0000-000000000001'::uuid = any(transaction_ids))
  from trips where id = 'ae000000-0000-4000-8000-000000000003')"

tests write_guards

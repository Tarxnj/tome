#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${NODE_PATH:?Set NODE_PATH to the folder containing the pg driver}"
probe=test/reliability/postgres-interruption.mjs
work="$(mktemp -d /tmp/tome-replay.XXXXXXXX)"
cleanup() {
 if test -e "$work/data/postmaster.pid";then
  pg_ctl -D "$work/data" -w -m fast stop || return 1
 fi
 rm -r -- "$work"
}
trap cleanup EXIT
unset PGSERVICE PGSERVICEFILE PGPASSWORD PGPASSFILE PGOPTIONS PGHOSTADDR PGSSLMODE
export PGHOST="$work" PGUSER=tome_test PGDATABASE=postgres PGDATA="$work/data" PGPORT=54792
initdb -D "$PGDATA" -U "$PGUSER" --auth-local=trust --auth-host=reject --locale=C --encoding=UTF8
start(){ pg_ctl -D "$PGDATA" -o "-h '' -k $PGHOST -p $PGPORT" -w -l "$work/postgres.log" start; }
start
psql -X -v ON_ERROR_STOP=1 -c "SELECT version(), current_setting('listen_addresses') AS network_listeners;"
TOME_TEST_POSTGRES=1 npm run test:framework -- \
 packages/engine-postgres/test/postgres-engine-and-store.test.ts \
 packages/engine-postgres/test/engine-schema.test.ts \
 packages/engine-postgres/test/postgres-listener.test.ts \
 packages/engine-postgres/test/transaction-boundaries.test.ts \
 packages/engine-postgres/test/replay-boundaries.test.ts \
 packages/engine-postgres/test/child-admission.test.ts \
 packages/engine-postgres/test/task-graph.test.ts \
 test/task-observation.test.ts \
 packages/engine-postgres/test/worker-recovery.test.ts
test "$(psql -XAt -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_namespace WHERE nspname LIKE 'test_%';")" = 0
export RUN_RESTART_PROBE=disposable-cluster
node test/reliability/postgres-idle.mjs
for mode in no yes;do
 export PROBE_DEDUPE="$mode" WITNESS="$work/receiver-$mode"
 status=0
 node "$probe" start || status=$?
 test "$status" -eq 77
 pg_ctl -D "$PGDATA" -w -m immediate stop
 start
 node "$probe" recover
done
node test/reliability/child-selection.mjs

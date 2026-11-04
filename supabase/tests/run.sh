#!/usr/bin/env bash
# Runs every migration and test against a throwaway database. Usage: supabase/tests/run.sh [psql connection flags]
set -e
cd "$(dirname "$0")/../.."
PSQL="psql -q -v ON_ERROR_STOP=1 ${PGFLAGS:--h /tmp -p 5433 -U postgres}"
dropdb ${PGFLAGS:--h /tmp -p 5433 -U postgres} --if-exists amkor_pm_test
createdb ${PGFLAGS:--h /tmp -p 5433 -U postgres} amkor_pm_test
$PSQL -d amkor_pm_test -f supabase/tests/supabase_stubs.sql
for f in supabase/migrations/*.sql; do echo "== $f"; $PSQL -d amkor_pm_test -f "$f"; done
for f in supabase/tests/*_test.sql; do echo "== $f"; $PSQL -d amkor_pm_test -f "$f" 2>&1 | grep -E "NOTICE|ERROR" || true; done

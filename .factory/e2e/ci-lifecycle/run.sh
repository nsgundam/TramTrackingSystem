#!/usr/bin/env bash
# Scripted harness for scripts/ci-lifecycle.sh (cases C1-C14). Bash 3.2 compatible (macOS).
set -u

usage() {
  cat <<'USAGE'
Usage: run.sh --out <dir> [--with-c6] [--with-c7] [--with-c11] <checkout path> [case...]

  <checkout path>  repo checkout (or worktree) to test; it is never modified by C3/C6.
                   C1/C2/C5 run its scripts/ci-lifecycle.sh in place (the script itself
                   builds dist/ and regenerates the prisma client, both gitignored).
                   Needs shuttle-tracking-backend/node_modules installed.
  case...          any of C1..C14 (default: C1 C2 C3 C4 C5 C8 C9 C10 C12 C13; C6 only with --with-c6,
                   C7 only with --with-c7, C11 only with --with-c11, C14 only when named explicitly)
  --out <dir>      result folder: <dir>/<case>/{output.txt,result.json} and <dir>/summary.txt

Cases
  C1 fresh DB green          exit 0, N migrations applied (N counted from prisma/migrations), both suites print pass line
  C2 rerun on same DB        second run exit 0, "No pending migrations", suites leave no rows behind
  C3 broken endOperationalTrip  scratch copy of the backend with the break; exit != 0 and an assertion named
  C4 DATABASE_URL unset      exit != 0, message names DATABASE_URL, no suite pass line   (no Docker)
  C5 DB unreachable          exit != 0 within 60s enforced here by background+kill        (no Docker)
  C6 ci-checks parity        scripts/ci-checks.sh exit status in <checkout> equals that in a temp worktree of origin/main
  C7 vehicle-state pins catch mutations  temp worktree of the checkout HEAD (checkout never modified); unmutated t16 suite
                             exits 0; each of 6 mutations alone (priority key of compareSourcesForSelection inverted; the one
                             SOURCE_FRESHNESS_WINDOW_MS in canonical-state.service.ts, SOURCE_OFFLINE_THRESHOLD_MS,
                             TRIP_INACTIVITY_TIMEOUT_MS changed; ingest stale source nulled; ingest .sort(compareSourcesForSelection)
                             inverted) => exit != 0 and a "not ok" line. Mutation g is also run against t44 (see journey note).
                             A mutation that does not apply exactly once is a harness FAIL. Targets the TT-49 module shape.
  C8 consent unset           (Docker) ci-lifecycle.sh on a fresh loopback DB with LIFECYCLE_DISPOSABLE_DATABASE unset: exit != 0 before
                             migrate with LIFECYCLE_DB_GUARD_REFUSED, no suite starts, no _prisma_migrations table in the DB (psql read-back)
  C9 remote host refused     (no Docker) each suite scripts/ci-lifecycle.sh runs (t5/t15/t16/t44 today), read from the checkout's
                             script so a suite added to CI is covered too, run directly with DATABASE_URL host *.example.invalid and a matching
                             consent: exit != 0 within 15s, marker present, no dependency.redis_failed, no pass line
  C10 consent names other DB (no Docker) each suite (as C9) with URL db tt_ci and consent tt_ci_other: refused (marker), within 15s, no pass line
  C11 U0 gap pins on base and head (opt-in; Docker; TT-44)  worktree of ddc7472 (own npm ci, prisma generate, migrate deploy, build)
                             and the checkout, each on its own fresh DB: tests/test_t44_vehicle_state_gap_pins.js (copied from the
                             checkout into the base) exits 0 with its pass line and no "not ok" on both; t16 at the checkout equals its merge-base with origin/main.
  C12 trailing space in URL (Docker) fresh loopback DB; DATABASE_URL = normal URL + one trailing space, consent = db name without the space:
                             prisma migrate deploy (normal URL), then only test_t5_operations.js: exit 0 and the T5 pass line (guard accepts)
  C13 trailing space, consent with space (no Docker) each suite (as C9) with URL <fixture creds>@localhost:<closed port>/tt_ci + one trailing
                             space and consent 'tt_ci ' (with the space): exit != 0 within 15s, marker, consent-variable reason, no pass line, no credentials in output
  C14 tie-break pins (TT-49; Docker, opt-in by naming it) temp worktree of the checkout HEAD, one fresh DB per run: unmutated
                             tests/test_t44_vehicle_state_gap_pins.js exits 0, its pass line, no "not ok", every R28 row ok (count read from the checkout's t44 per-path R28 titles, x ingest/refresh);
                             mutation "comparator id key uses localeCompare" => exit != 0, no pass line, "not ok" on R28 rows of ingest AND refresh
  C1 C2 C3 C7 C11 C14 pass LIFECYCLE_DISPOSABLE_DATABASE equal to the database name in their db_url (the guard needs it).

Runner wrapping (required, the harness does not lock itself):
  C1 C2 C3 C7 C8 C11 C12 start disposable containers (postgis/postgis:16-3.4-alpine, redis:alpine; free ports,
  throwaway creds, removed with docker rm -f -v in a trap):
      ~/enacex/bin/enx-lock db -- run.sh --out DIR CHECKOUT C1 C2 C3
  C14 needs Docker too (one disposable pair, 2 builds); run it alone:
      ~/enacex/bin/enx-lock db -- run.sh --out DIR CHECKOUT C14
  C7 needs Docker too (one disposable postgis+redis pair, a fresh database per run, 6 builds, slow); run it alone:
      ~/enacex/bin/enx-lock db -- run.sh --out DIR --with-c7 CHECKOUT C7
  C11 needs Docker too, two npm ci/builds (opt-in); run it alone:
      ~/enacex/bin/enx-lock db -- run.sh --out DIR --with-c11 CHECKOUT C11
  C6 is a full typecheck/build/test run, twice (also compose config; needs docker CLI, rg):
      ~/enacex/bin/enx-lock heavy -- run.sh --out DIR --with-c6 CHECKOUT C6
  C4 C5 C9 C10 C13 need neither Docker nor a lock beyond short runtime.
Exit status: non-zero if any selected case fails.
USAGE
}

OUT=""; WITH_C6=0; WITH_C7=0; WITH_C11=0; CHECKOUT=""; CASES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="${2:-}"; shift 2 ;;
    --with-c6) WITH_C6=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --with-c7) WITH_C7=1; shift ;;
    --with-c11) WITH_C11=1; shift ;;
    C[1-9]|C1[0-4]) CASES="$CASES $1"; shift ;;
    *) if [ -z "$CHECKOUT" ]; then CHECKOUT="$1"; shift; else echo "unknown arg: $1" >&2; usage >&2; exit 2; fi ;;
  esac
done
[ -n "$OUT" ] && [ -n "$CHECKOUT" ] || { usage >&2; exit 2; }
[ -f "$CHECKOUT/scripts/ci-lifecycle.sh" ] || { echo "no scripts/ci-lifecycle.sh in $CHECKOUT" >&2; exit 2; }
CHECKOUT="$(CDPATH= cd -- "$CHECKOUT" && pwd)"
mkdir -p "$OUT"; OUT="$(CDPATH= cd -- "$OUT" && pwd)"
if [ -z "$CASES" ]; then
  CASES="C1 C2 C3 C4 C5 C8 C9 C10 C12 C13"; [ "$WITH_C6" = 1 ] && CASES="$CASES C6"
  [ "$WITH_C7" = 1 ] && CASES="$CASES C7"
  [ "$WITH_C11" = 1 ] && CASES="$CASES C11"
fi
[ -d "$CHECKOUT/shuttle-tracking-backend/node_modules" ] || { echo "install backend deps first (npm ci)" >&2; exit 2; }

wants() { case " $CASES " in *" $1 "*) return 0 ;; esac; return 1; }
need_docker=0; for c in C1 C2 C3 C7 C8 C11 C12 C14; do wants $c && need_docker=1; done
wants C6 && need_docker=1

RUN_ID="$$-$(date +%s)"
DB="ttci-db-$RUN_ID"; RD="ttci-redis-$RUN_ID"
SCRATCH="$(mktemp -d "${TMPDIR:-/tmp}/ttci-scratch.XXXXXX")"
C6_WT=""; C7_WT=""; C11_WT=""; C14_WT=""
PGUSER_=tt_ci; PGPASS_=tt_ci_throwaway

cleanup() {
  docker rm -f -v "$DB" "$RD" >/dev/null 2>&1 || true
  if [ -n "$C6_WT" ]; then git -C "$CHECKOUT" worktree remove --force "$C6_WT" >/dev/null 2>&1 || true; git -C "$CHECKOUT" worktree prune >/dev/null 2>&1 || true; fi
  if [ -n "$C7_WT" ]; then git -C "$CHECKOUT" worktree remove --force "$C7_WT" >/dev/null 2>&1 || true; git -C "$CHECKOUT" worktree prune >/dev/null 2>&1 || true; fi
  if [ -n "$C14_WT" ]; then git -C "$CHECKOUT" worktree remove --force "$C14_WT" >/dev/null 2>&1 || true; git -C "$CHECKOUT" worktree prune >/dev/null 2>&1 || true; fi
  if [ -n "$C11_WT" ]; then git -C "$CHECKOUT" worktree remove --force "$C11_WT" >/dev/null 2>&1 || true; git -C "$CHECKOUT" worktree prune >/dev/null 2>&1 || true; fi
  rm -rf "$SCRATCH"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

free_port() { python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])'; }
now() { date +%s; }

PGP=""; RDP=""
start_containers() {
  PGP=$(free_port); RDP=$(free_port)
  docker run -d --name "$DB" -e POSTGRES_USER=$PGUSER_ -e POSTGRES_PASSWORD=$PGPASS_ -e POSTGRES_DB=postgres -p 127.0.0.1:$PGP:5432 postgis/postgis:16-3.4-alpine >/dev/null || return 1
  docker run -d --name "$RD" -p 127.0.0.1:$RDP:6379 redis:alpine >/dev/null || return 1
  local i ok=0
  for i in $(seq 1 60); do
    if docker exec "$DB" psql -U $PGUSER_ -h 127.0.0.1 -d postgres -Atc 'select 1' >/dev/null 2>&1 \
       && docker exec "$RD" redis-cli ping >/dev/null 2>&1; then ok=$((ok+1)); [ $ok -ge 2 ] && return 0; else ok=0; fi
    sleep 2
  done
  echo "containers not ready in 120s" >&2; return 1
}
# fresh database per case inside the one throwaway container
new_db() { docker exec "$DB" psql -U $PGUSER_ -h 127.0.0.1 -d postgres -Atc "create database $1" >/dev/null; }
db_url() { echo "postgres://$PGUSER_:$PGPASS_@localhost:$PGP/$1"; }
redis_url() { echo "redis://localhost:$RDP"; }
count_rows() { # db table
  docker exec "$DB" psql -U $PGUSER_ -h 127.0.0.1 -d "$1" -Atc "select count(*) from $2" 2>/dev/null
}

PASSN=0; FAILN=0; STARTED=0
CASE_DIR=""; CASE_OUT=""; T0=0; FAILMSG=""
begin_case() { CASE_DIR="$OUT/$1"; mkdir -p "$CASE_DIR"; CASE_OUT="$CASE_DIR/output.txt"; : > "$CASE_OUT"; T0=$(now); FAILMSG=""; EXTRA=""; }
check() { # description command...   (records first failing assertion)
  local d="$1"; shift
  if "$@"; then echo "  ok: $d" >> "$CASE_DIR/assertions.txt"; else echo "  FAIL: $d" >> "$CASE_DIR/assertions.txt"; [ -z "$FAILMSG" ] && FAILMSG="$d"; fi
}
has() { grep -Fq -- "$2" "$1"; }
hasnot() { ! grep -Fq -- "$2" "$1"; }
differs() { ! cmp -s "$1" "$2"; }
end_case() { # name exitcode
  local name="$1" code="$2" secs=$(( $(now) - T0 )) status=PASS
  [ -n "$FAILMSG" ] && status=FAIL
  if [ "$status" = PASS ]; then PASSN=$((PASSN+1)); else FAILN=$((FAILN+1)); fi
  printf '{"case":"%s","status":"%s","exit_code":%s,"seconds":%s%s}\n' "$name" "$status" "$code" "$secs" "$EXTRA" > "$CASE_DIR/result.json"
  printf '%s %s exit=%s %ss%s\n' "$status" "$name" "$code" "$secs" "${FAILMSG:+  (first failed: $FAILMSG)}" | tee -a "$OUT/summary.txt"
}

BASE_PASS_T5='T5 Operations/Trip transaction and race integration tests passed.'
BASE_PASS_T15='T15 tracking identity, assignment, and lifecycle integration tests passed.'
PASS_T16='T16 vehicle state pins passed'
PASS_T44='T44 vehicle state gap pins passed'
migration_count() { find "$1/shuttle-tracking-backend/prisma/migrations" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' '; }
: > "$OUT/summary.txt"

# ---- container-backed cases -------------------------------------------------
if [ $need_docker = 1 ] && { wants C1 || wants C2 || wants C3 || wants C7 || wants C8 || wants C11 || wants C12 || wants C14; }; then
  if ! start_containers; then
    for c in C1 C2 C3 C7 C8 C11 C12 C14; do wants $c && { begin_case $c; FAILMSG="containers failed to start"; end_case $c 99; }; done
    for c in C1 C2 C3 C7 C8 C11 C12 C14; do CASES="$(echo " $CASES " | sed "s/ $c / /g")"; done
  fi
fi

if wants C1; then
  begin_case C1; new_db c1
  N=$(migration_count "$CHECKOUT")
  ( cd "$CHECKOUT" && DATABASE_URL="$(db_url c1)" LIFECYCLE_DISPOSABLE_DATABASE=c1 REDIS_URL="$(redis_url)" bash scripts/ci-lifecycle.sh ) > "$CASE_OUT" 2>&1; rc=$?
  : > "$CASE_DIR/assertions.txt"
  check "exit code 0" [ $rc -eq 0 ]
  check "prisma found $N migrations" has "$CASE_OUT" "$N migrations found in prisma/migrations"
  check "applied $N migrations" [ "$(grep -c '^Applying migration' "$CASE_OUT")" -eq "$N" ]
  check "T5 pass line" has "$CASE_OUT" "$BASE_PASS_T5"
  check "T15 pass line" has "$CASE_OUT" "$BASE_PASS_T15"
  if [ -f "$CHECKOUT/shuttle-tracking-backend/tests/test_t16_vehicle_state_pins.js" ]; then
    check "T16 pass line" has "$CASE_OUT" "$PASS_T16"
    check "T16 row 'priority wins over id order' ok (ingest)" has "$CASE_OUT" "ok - table: 2 sources, priority wins over id order (ingest)"
    check "T16 row 'priority wins over id order' ok (refresh)" has "$CASE_OUT" "ok - table: 2 sources, priority wins over id order (refresh)"
  fi
  if [ -f "$CHECKOUT/shuttle-tracking-backend/tests/test_t44_vehicle_state_gap_pins.js" ]; then
    check "T44 pass line" has "$CASE_OUT" "$PASS_T44"
    check "T44 no not-ok line" hasnot "$CASE_OUT" "not ok"
  fi
  end_case C1 $rc
fi

if wants C2; then
  begin_case C2; new_db c2
  : > "$CASE_DIR/assertions.txt"
  ( cd "$CHECKOUT" && DATABASE_URL="$(db_url c2)" LIFECYCLE_DISPOSABLE_DATABASE=c2 REDIS_URL="$(redis_url)" bash scripts/ci-lifecycle.sh ) > "$CASE_DIR/run1.txt" 2>&1; rc1=$?
  ( cd "$CHECKOUT" && DATABASE_URL="$(db_url c2)" LIFECYCLE_DISPOSABLE_DATABASE=c2 REDIS_URL="$(redis_url)" bash scripts/ci-lifecycle.sh ) > "$CASE_OUT" 2>&1; rc=$?
  check "first run exit 0" [ $rc1 -eq 0 ]
  check "second run exit 0" [ $rc -eq 0 ]
  check "second run: no pending migrations" has "$CASE_OUT" "No pending migrations to apply"
  check "second run: no migration applied" hasnot "$CASE_OUT" "Applying migration"
  check "second run: T5 pass line" has "$CASE_OUT" "$BASE_PASS_T5"
  check "second run: T15 pass line" has "$CASE_OUT" "$BASE_PASS_T15"
  for t in routes vehicles trips tracking_sources tracking_assignments gps_tracks; do
    check "table $t empty after suites (cleanup)" [ "$(count_rows c2 $t)" = "0" ]
  done
  check "no leftover T16 redis keys" [ "$(docker exec "$RD" redis-cli --scan --pattern "*T16_*" | wc -l | tr -d " ")" = "0" ]
  end_case C2 $rc
fi

if wants C3; then
  begin_case C3; new_db c3
  : > "$CASE_DIR/assertions.txt"
  COPY="$SCRATCH/c3"; mkdir -p "$COPY"
  cp -R "$CHECKOUT/scripts" "$COPY/scripts"
  mkdir -p "$COPY/shuttle-tracking-backend"
  # copy backend (clone-on-write where APFS allows) without dist; node_modules copied so prisma generate cannot touch the checkout
  for e in $(ls -A "$CHECKOUT/shuttle-tracking-backend"); do
    [ "$e" = dist ] && continue
    cp -cR "$CHECKOUT/shuttle-tracking-backend/$e" "$COPY/shuttle-tracking-backend/$e" 2>/dev/null || cp -R "$CHECKOUT/shuttle-tracking-backend/$e" "$COPY/shuttle-tracking-backend/$e"
  done
  F="$COPY/shuttle-tracking-backend/src/services/operations.service.ts"
  cp "$F" "$SCRATCH/ops.orig"
  python3 -I - "$F" <<'PY'
import sys
p=sys.argv[1]; s=open(p).read()
i=s.index('export const endOperationalTrip')
j=s.index('const endedTrip = await tx.trip.update({', i)
k=s.index('});', j)+3
s=s[:j]+'const endedTrip = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });'+s[k:]
open(p,'w').write(s)
PY
  pyrc=$?
  { echo "--- scratch break (copy only) ---"; diff "$SCRATCH/ops.orig" "$F"; echo "--- run ---"; } > "$CASE_OUT"
  check "break applied to the copy" [ $pyrc -eq 0 ]
  check "break differs from original" differs "$SCRATCH/ops.orig" "$F"
  ( cd "$COPY" && DATABASE_URL="$(db_url c3)" LIFECYCLE_DISPOSABLE_DATABASE=c3 REDIS_URL="$(redis_url)" bash scripts/ci-lifecycle.sh ) >> "$CASE_OUT" 2>&1; rc=$?
  check "exit code non-zero" [ $rc -ne 0 ]
  check "assertion named (ERR_ASSERTION / AssertionError)" grep -Eq 'ERR_ASSERTION|AssertionError' "$CASE_OUT"
  check "no pass line from the failing suite chain" hasnot "$CASE_OUT" "$BASE_PASS_T15"
  check "checkout source untouched (git status clean for src)" [ -z "$(git -C "$CHECKOUT" status --short -- shuttle-tracking-backend/src)" ]
  end_case C3 $rc
fi

# ---- C4: no Docker ------------------------------------------------------------
if wants C4; then
  begin_case C4
  : > "$CASE_DIR/assertions.txt"
  ( cd "$CHECKOUT" && env -u DATABASE_URL REDIS_URL=redis://localhost:1 bash scripts/ci-lifecycle.sh ) > "$CASE_OUT" 2>&1; rc=$?
  check "exit code non-zero" [ $rc -ne 0 ]
  check "message names DATABASE_URL" has "$CASE_OUT" "DATABASE_URL"
  check "message says required" has "$CASE_OUT" "is required"
  check "no suite pass line" hasnot "$CASE_OUT" " passed."
  check "migrations not attempted" hasnot "$CASE_OUT" "== Apply migrations =="
  end_case C4 $rc
fi

# ---- C5: bounded by the harness ---------------------------------------------------
if wants C5; then
  begin_case C5
  : > "$CASE_DIR/assertions.txt"
  CLOSED=$(free_port)
  ( cd "$CHECKOUT" && DATABASE_URL="postgres://$PGUSER_:$PGPASS_@localhost:$CLOSED/tt_ci" REDIS_URL="redis://localhost:$CLOSED" LIFECYCLE_DISPOSABLE_DATABASE=tt_ci exec bash scripts/ci-lifecycle.sh ) > "$CASE_OUT" 2>&1 &
  pid=$!; killed=0; s=$(now)
  while kill -0 $pid 2>/dev/null; do
    if [ $(( $(now) - s )) -ge 60 ]; then
      killed=1; pkill -TERM -P $pid 2>/dev/null; kill -TERM $pid 2>/dev/null; sleep 2; pkill -KILL -P $pid 2>/dev/null; kill -KILL $pid 2>/dev/null; break
    fi
    sleep 1
  done
  wait $pid 2>/dev/null; rc=$?
  el=$(( $(now) - s ))
  EXTRA=",\"bound_seconds\":60,\"elapsed_seconds\":$el,\"killed_by_harness\":$killed"
  echo "harness-enforced bound: 60s; elapsed ${el}s; killed=$killed (this Mac has no timeout/gtimeout)" >> "$CASE_DIR/assertions.txt"
  check "not killed at the 60s bound (no hang)" [ $killed -eq 0 ]
  check "exit code non-zero" [ $rc -ne 0 ]
  check "no suite pass line" hasnot "$CASE_OUT" " passed."
  check "reached the migrate phase" has "$CASE_OUT" "== Apply migrations =="
  check "error output present (P1001 or connection error)" grep -Eq 'P1001|ECONNREFUSED|Can.t reach' "$CASE_OUT"
  end_case C5 $rc
fi

# ---- C6: parity with origin/main ---------------------------------------------------
if wants C6; then
  begin_case C6
  : > "$CASE_DIR/assertions.txt"
  BASE_SHA=$(git -C "$CHECKOUT" rev-parse origin/main 2>/dev/null)
  if [ -z "$BASE_SHA" ]; then FAILMSG="origin/main not found in checkout"; end_case C6 99
  else
    C6_WT="$SCRATCH/c6-main"
    git -C "$CHECKOUT" worktree add --detach "$C6_WT" "$BASE_SHA" >/dev/null 2>&1 || { FAILMSG="worktree add failed"; }
    if [ -z "$FAILMSG" ]; then
      for d in shuttle-tracking-backend shuttle-tracking-web; do
        [ -d "$CHECKOUT/$d/node_modules" ] && { cp -cR "$CHECKOUT/$d/node_modules" "$C6_WT/$d/node_modules" 2>/dev/null || cp -R "$CHECKOUT/$d/node_modules" "$C6_WT/$d/node_modules"; }
      done
      for d in shuttle-tracking-backend shuttle-tracking-web; do
        check "$d package-lock equal to origin/main (same deps in both runs)" cmp -s "$CHECKOUT/$d/package-lock.json" "$C6_WT/$d/package-lock.json"
      done
      ( cd "$CHECKOUT" && bash scripts/ci-checks.sh ) > "$CASE_OUT" 2>&1; rc_head=$?
      ( cd "$C6_WT" && bash scripts/ci-checks.sh ) > "$CASE_DIR/output-origin-main.txt" 2>&1; rc_base=$?
      EXTRA=",\"head_exit\":$rc_head,\"origin_main_exit\":$rc_base,\"origin_main_sha\":\"$BASE_SHA\""
      check "same exit status head=$rc_head origin/main=$rc_base" [ $rc_head -eq $rc_base ]
      [ $rc_head -ne 0 ] && echo "  note: both exits non-zero; parity holds but compare output.txt vs output-origin-main.txt" >> "$CASE_DIR/assertions.txt"
      end_case C6 $rc_head
    else end_case C6 99; fi
  fi
fi

# ---- C7: the vehicle-state pins turn red on each mutation ---------------------------
if wants C7; then
  begin_case C7
  : > "$CASE_DIR/assertions.txt"
  T16=shuttle-tracking-backend/tests/test_t16_vehicle_state_pins.js
  SVC=shuttle-tracking-backend/src/services
  HEAD_SHA=$(git -C "$CHECKOUT" rev-parse HEAD)
  C7_WT="$SCRATCH/c7"
  git -C "$CHECKOUT" worktree add --detach "$C7_WT" "$HEAD_SHA" >/dev/null 2>&1 || FAILMSG="worktree add failed"
  [ -z "$FAILMSG" ] && check "t16 suite exists at HEAD" [ -f "$C7_WT/$T16" ]
  if [ -z "$FAILMSG" ]; then
    cp -cR "$CHECKOUT/shuttle-tracking-backend/node_modules" "$C7_WT/shuttle-tracking-backend/node_modules" 2>/dev/null || cp -R "$CHECKOUT/shuttle-tracking-backend/node_modules" "$C7_WT/shuttle-tracking-backend/node_modules"
    # name@@file under src/services@@old@@new  (each old text must occur exactly once)
    MUTS="control@@-@@-@@-
a-invert-priority-key@@canonical-state.service.ts@@if (left.priority !== right.priority) return left.priority - right.priority;@@if (left.priority !== right.priority) return right.priority - left.priority;
b-SOURCE_FRESHNESS_WINDOW_MS-60s@@canonical-state.service.ts@@export const SOURCE_FRESHNESS_WINDOW_MS = 30_000;@@export const SOURCE_FRESHNESS_WINDOW_MS = 60_000;
d-SOURCE_OFFLINE_THRESHOLD_MS-10min@@tracking.service.ts@@export const SOURCE_OFFLINE_THRESHOLD_MS = 5 * 60_000;@@export const SOURCE_OFFLINE_THRESHOLD_MS = 10 * 60_000;
e-TRIP_INACTIVITY_TIMEOUT_MS-30min@@trip-activity.service.ts@@export const TRIP_INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000;@@export const TRIP_INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000;
f-null-ingest-stale-source@@canonical-state.service.ts@@source: { id: top.id, type: asTrackingSourceType(top.type) }@@source: undefined
g-invert-ingest-sort@@tracking.service.ts@@    .sort(compareSourcesForSelection);@@    .sort((l, r) => compareSourcesForSelection(r, l));"
    n=0
    while IFS= read -r m; do
      [ -z "$m" ] && continue
      n=$((n+1)); name=${m%%@@*}; r=${m#*@@}; file=${r%%@@*}; r=${r#*@@}; old=${r%%@@*}; new=${r#*@@}
      git -C "$C7_WT" checkout -q -- shuttle-tracking-backend/src
      if [ "$file" != "-" ]; then
        python3 -I -c '
import sys
p,old,new=sys.argv[1:4]
s=open(p).read()
if s.count(old)!=1: sys.exit(3)
open(p,"w").write(s.replace(old,new))
' "$C7_WT/$SVC/$file" "$old" "$new"
        arc=$?
        if [ $arc -ne 0 ]; then
          echo "$name MUTATION NOT APPLIED (pattern not found exactly once in $file)" >> "$CASE_OUT"
          check "$name: mutation applied" false; continue
        fi
        if git -C "$C7_WT" diff --quiet -- "$SVC/$file"; then
          echo "$name MUTATION LEFT FILE UNCHANGED" >> "$CASE_OUT"; check "$name: mutation changed the file" false; continue
        fi
        git -C "$C7_WT" diff -- "$SVC/$file" > "$CASE_DIR/$name.diff"
      fi
      new_db c7_$n
      ( cd "$C7_WT/shuttle-tracking-backend" && export DATABASE_URL="$(db_url c7_$n)" LIFECYCLE_DISPOSABLE_DATABASE=c7_$n REDIS_URL="$(redis_url)" \
          && npx prisma migrate deploy >/dev/null 2>&1 && npm run build >/dev/null 2>&1 && node tests/test_t16_vehicle_state_pins.js ) > "$CASE_DIR/$name.txt" 2>&1; mrc=$?
      nok=$(grep -c '^not ok' "$CASE_DIR/$name.txt")
      first=$(grep -m1 '^not ok' "$CASE_DIR/$name.txt")
      # g (ingest sort call site) is also run against t44: the same worktree/DB, the mutation still applied. Caught if either suite fails.
      case "$name" in g-*)
        ( cd "$C7_WT/shuttle-tracking-backend" && export DATABASE_URL="$(db_url c7_$n)" LIFECYCLE_DISPOSABLE_DATABASE=c7_$n REDIS_URL="$(redis_url)" \
            && node tests/test_t44_vehicle_state_gap_pins.js ) > "$CASE_DIR/$name.t44.txt" 2>&1; mrc44=$?
        nok44=$(grep -c '^not ok' "$CASE_DIR/$name.t44.txt")
        echo "$name t16: exit=$mrc not_ok=$nok ; t44: exit=$mrc44 not_ok=$nok44 first: $(grep -m1 '^not ok' "$CASE_DIR/$name.t44.txt")" >> "$CASE_OUT"
        [ $mrc44 -ne 0 ] && [ $mrc -eq 0 ] && mrc=$mrc44
        nok=$((nok + nok44)); [ -z "$first" ] && first=$(grep -m1 '^not ok' "$CASE_DIR/$name.t44.txt")
        ;;
      esac
      if [ "$name" = control ]; then
        echo "$name exit=$mrc (want 0) not_ok=$nok" >> "$CASE_OUT"
        check "control (unmutated): exit 0" [ $mrc -eq 0 ]
        check "control (unmutated): t16 pass line" has "$CASE_DIR/$name.txt" "$PASS_T16"
        check "control (unmutated): no not-ok line" [ "$nok" -eq 0 ]
      else
        echo "$name exit=$mrc (want !=0) not_ok=$nok first: ${first:-none}" >> "$CASE_OUT"
        check "$name: exit non-zero" [ $mrc -ne 0 ]
        check "$name: at least one 'not ok' line" [ "$nok" -gt 0 ]
        case "$name" in
          g-*) check "$name: not both suites pass (t16 or t44 red)" sh -c '! { grep -Fq -e "$2" "$1" && grep -Fq -e "$4" "$3"; }' _ "$CASE_DIR/$name.txt" "$PASS_T16" "$CASE_DIR/$name.t44.txt" "$PASS_T44" ;;
          *) check "$name: no t16 pass line" hasnot "$CASE_DIR/$name.txt" "$PASS_T16" ;;
        esac
      fi
    done <<MUTEOF
$MUTS
MUTEOF
    git -C "$C7_WT" checkout -q -- shuttle-tracking-backend/src
    EXTRA=",\"head_sha\":\"$HEAD_SHA\",\"runs\":$n"
    check "checkout source untouched (git status clean for src)" [ -z "$(git -C "$CHECKOUT" status --short -- shuttle-tracking-backend/src)" ]
  fi
  end_case C7 0
fi

# ---- C14: the tie-break rows of the T44 pins catch a comparator mutation (TT-49; Docker, named explicitly) -------
if wants C14; then
  begin_case C14
  : > "$CASE_DIR/assertions.txt"
  T44=shuttle-tracking-backend/tests/test_t44_vehicle_state_gap_pins.js
  SVC=shuttle-tracking-backend/src/services
  HEAD_SHA=$(git -C "$CHECKOUT" rev-parse HEAD)
  C14_WT="$SCRATCH/c14"
  git -C "$CHECKOUT" worktree add --detach "$C14_WT" "$HEAD_SHA" >/dev/null 2>&1 || FAILMSG="worktree add failed"
  [ -z "$FAILMSG" ] && check "t44 suite exists at HEAD" [ -f "$C14_WT/$T44" ]
  if [ -z "$FAILMSG" ]; then
    cp -cR "$CHECKOUT/shuttle-tracking-backend/node_modules" "$C14_WT/shuttle-tracking-backend/node_modules" 2>/dev/null || cp -R "$CHECKOUT/shuttle-tracking-backend/node_modules" "$C14_WT/shuttle-tracking-backend/node_modules"
    # per-path R28 rows = test titles in the checkout's t44 that carry the (${path}) suffix; the loop there runs each for ingest and refresh
    R28_PER_PATH=$(grep -c 'inWorld(`R28:.*(${path})`' "$C14_WT/$T44")
    CMP_OLD='  if (left.id < right.id) return -1;'
    CMP_NEW='  if (left.id.localeCompare(right.id) !== 0) return left.id.localeCompare(right.id);'
    F14="$C14_WT/$SVC/canonical-state.service.ts"
    for run in control mutated; do
      git -C "$C14_WT" checkout -q -- shuttle-tracking-backend/src
      if [ $run = mutated ]; then
        python3 -I -c '
import sys
p,old,new=sys.argv[1:4]
s=open(p).read()
if s.count(old)!=1: sys.exit(3)
open(p,"w").write(s.replace(old,new))
' "$F14" "$CMP_OLD" "$CMP_NEW"
        arc=$?
        check "mutated: comparator id key mutation applied exactly once" [ $arc -eq 0 ]
        [ $arc -ne 0 ] && { echo "mutated MUTATION NOT APPLIED" >> "$CASE_OUT"; continue; }
        git -C "$C14_WT" diff -- "$SVC/canonical-state.service.ts" > "$CASE_DIR/mutated.diff"
        check "mutated: the file changed" [ -s "$CASE_DIR/mutated.diff" ]
      fi
      new_db c14_$run
      ( cd "$C14_WT/shuttle-tracking-backend" && export DATABASE_URL="$(db_url c14_$run)" LIFECYCLE_DISPOSABLE_DATABASE=c14_$run REDIS_URL="$(redis_url)" \
          && npx prisma migrate deploy >/dev/null 2>&1 && npm run build >/dev/null 2>&1 && node tests/test_t44_vehicle_state_gap_pins.js ) > "$CASE_DIR/$run.txt" 2>&1; rc=$?
      r28ok=$(grep -c '^ok - R28' "$CASE_DIR/$run.txt"); r28no=$(grep -c '^not ok - R28' "$CASE_DIR/$run.txt")
      { echo "$run exit=$rc r28_ok=$r28ok r28_not_ok=$r28no"; grep -E '^(not )?ok - R28' "$CASE_DIR/$run.txt" | sed 's/^/  /'; } >> "$CASE_OUT"
      if [ $run = control ]; then
        check "control: exit 0" [ $rc -eq 0 ]
        check "control: t44 pass line" has "$CASE_DIR/$run.txt" "$PASS_T44"
        check "control: no not-ok line" [ "$(grep -c '^not ok' "$CASE_DIR/$run.txt")" -eq 0 ]
        check "R28 rows per path read from the checkout's t44 ($R28_PER_PATH, floor 1)" [ "$R28_PER_PATH" -ge 1 ]
        check "control: all $((R28_PER_PATH * 2)) R28 rows ok ($R28_PER_PATH x ingest, refresh)" [ "$r28ok" -eq $((R28_PER_PATH * 2)) ]
        check "control: R28 ingest rows ok ($R28_PER_PATH)" [ "$(grep -c '^ok - R28.*(ingest)' "$CASE_DIR/$run.txt")" -eq "$R28_PER_PATH" ]
        check "control: R28 refresh rows ok ($R28_PER_PATH)" [ "$(grep -c '^ok - R28.*(refresh)' "$CASE_DIR/$run.txt")" -eq "$R28_PER_PATH" ]
      else
        check "mutated: exit non-zero" [ $rc -ne 0 ]
        check "mutated: no t44 pass line" hasnot "$CASE_DIR/$run.txt" "$PASS_T44"
        check "mutated: not ok on an R28 ingest row" grep -Eq '^not ok - R28.*\(ingest\)' "$CASE_DIR/$run.txt"
        check "mutated: not ok on an R28 refresh row" grep -Eq '^not ok - R28.*\(refresh\)' "$CASE_DIR/$run.txt"
      fi
    done
    git -C "$C14_WT" checkout -q -- shuttle-tracking-backend/src
    EXTRA=",\"head_sha\":\"$HEAD_SHA\""
    check "checkout source untouched (git status clean for src)" [ -z "$(git -C "$CHECKOUT" status --short -- shuttle-tracking-backend/src)" ]
  fi
  end_case C14 0
fi

# ---- C11: TT-44 U0 gap pins pass on base ddc7472 and on the head (opt-in, Docker) --------
if wants C11; then
  begin_case C11
  : > "$CASE_DIR/assertions.txt"
  U0=shuttle-tracking-backend/tests/test_t44_vehicle_state_gap_pins.js
  T16=shuttle-tracking-backend/tests/test_t16_vehicle_state_pins.js
  PASS_U0='T44 vehicle state gap pins passed'
  BASE_FIXED=ddc7472
  new_db c11_base; new_db c11_head
  C11_WT="$SCRATCH/c11-base"
  git -C "$CHECKOUT" worktree add --detach "$C11_WT" "$BASE_FIXED" >/dev/null 2>&1 || FAILMSG="base worktree add failed"
  [ -z "$FAILMSG" ] && check "U0 file exists in the checkout" [ -f "$CHECKOUT/$U0" ]
  if [ -z "$FAILMSG" ]; then
    cp "$CHECKOUT/$U0" "$C11_WT/$U0"
    ( cd "$C11_WT/shuttle-tracking-backend" && export DATABASE_URL="$(db_url c11_base)" REDIS_URL="$(redis_url)" LIFECYCLE_DISPOSABLE_DATABASE=c11_base \
        && npm ci >/dev/null 2>&1 && npx prisma generate >/dev/null 2>&1 && npx prisma migrate deploy >/dev/null 2>&1 && npm run build >/dev/null 2>&1 \
        && node tests/test_t44_vehicle_state_gap_pins.js ) > "$CASE_DIR/base.txt" 2>&1; brc=$?
    ( cd "$CHECKOUT/shuttle-tracking-backend" && export DATABASE_URL="$(db_url c11_head)" REDIS_URL="$(redis_url)" LIFECYCLE_DISPOSABLE_DATABASE=c11_head \
        && npx prisma generate >/dev/null 2>&1 && npx prisma migrate deploy >/dev/null 2>&1 && npm run build >/dev/null 2>&1 \
        && node tests/test_t44_vehicle_state_gap_pins.js ) > "$CASE_DIR/head.txt" 2>&1; hrc=$?
    { echo "base ($BASE_FIXED) exit=$brc"; echo "head exit=$hrc"; } > "$CASE_OUT"
    check "base ($BASE_FIXED): exit 0" [ $brc -eq 0 ]
    check "base ($BASE_FIXED): U0 pass line" has "$CASE_DIR/base.txt" "$PASS_U0"
    check "base ($BASE_FIXED): no not-ok line" [ "$(grep -c '^not ok' "$CASE_DIR/base.txt")" -eq 0 ]
    check "head: exit 0" [ $hrc -eq 0 ]
    check "head: U0 pass line" has "$CASE_DIR/head.txt" "$PASS_U0"
    check "head: no not-ok line" [ "$(grep -c '^not ok' "$CASE_DIR/head.txt")" -eq 0 ]
    # TT-44 must not edit t16. Compare with the merge-base with origin/main (not ddc7472: main gained the TRA-1 guard lines after it).
    MB=$(git -C "$CHECKOUT" merge-base HEAD origin/main 2>/dev/null)
    check "t16 at the checkout equals its merge-base with origin/main (${MB:-none})" sh -c '[ -n "$1" ] && git -C "$2" diff --quiet "$1" -- "$3"' _ "$MB" "$CHECKOUT" $T16
    EXTRA=",\"head_sha\":\"$(git -C "$CHECKOUT" rev-parse HEAD)\",\"base_sha\":\"$BASE_FIXED\",\"base_exit\":$brc,\"head_exit\":$hrc"
  fi
  end_case C11 0
fi

# ---- C8: consent unset, first suite refuses, DB untouched (Docker) -------------------
if wants C8; then
  begin_case C8; new_db c8
  : > "$CASE_DIR/assertions.txt"
  ( cd "$CHECKOUT" && env -u LIFECYCLE_DISPOSABLE_DATABASE DATABASE_URL="$(db_url c8)" REDIS_URL="$(redis_url)" bash scripts/ci-lifecycle.sh ) > "$CASE_OUT" 2>&1; rc=$?
  check "exit code non-zero" [ $rc -ne 0 ]
  check "guard marker LIFECYCLE_DB_GUARD_REFUSED printed" has "$CASE_OUT" "LIFECYCLE_DB_GUARD_REFUSED"
  check "refused before migrate: no migrations step" hasnot "$CASE_OUT" "== Apply migrations =="
  check "refused before the suites: T5 never started" hasnot "$CASE_OUT" "== T5 operations suite =="
  check "refused before the suites: T15 never started" hasnot "$CASE_OUT" "== T15 tracking lifecycle suite =="
  check "refused before the suites: T16 never started" hasnot "$CASE_OUT" "== T16 vehicle state pins =="
  check "refused before the suites: T44 never started" hasnot "$CASE_OUT" "== T44 vehicle state gap pins =="
  check "no suite pass line" hasnot "$CASE_OUT" " passed"
  r=$(docker exec "$DB" psql -U $PGUSER_ -h 127.0.0.1 -d c8 -Atc "select to_regclass('public._prisma_migrations') is null" 2>&1)
  echo "psql read-back _prisma_migrations absent in c8 (t = table does not exist): $r" >> "$CASE_OUT"
  check "psql read-back: _prisma_migrations does not exist (migrate never ran)" [ "$r" = "t" ]
  end_case C8 $rc
fi

# ---- C12: trailing space in DATABASE_URL, consent without it (Docker) ----------------
if wants C12; then
  begin_case C12; new_db c12
  : > "$CASE_DIR/assertions.txt"
  ( cd "$CHECKOUT/shuttle-tracking-backend" && DATABASE_URL="$(db_url c12)" REDIS_URL="$(redis_url)" npx prisma migrate deploy ) > "$CASE_OUT" 2>&1; mrc=$?
  check "migrate deploy (normal URL) exit 0" [ $mrc -eq 0 ]
  echo "--- T5 suite, DATABASE_URL with one trailing space ---" >> "$CASE_OUT"
  ( cd "$CHECKOUT/shuttle-tracking-backend" && DATABASE_URL="$(db_url c12) " LIFECYCLE_DISPOSABLE_DATABASE=c12 REDIS_URL="$(redis_url)" node tests/test_t5_operations.js ) >> "$CASE_OUT" 2>&1; rc=$?
  check "T5 exit code 0" [ $rc -eq 0 ]
  check "T5 pass line" has "$CASE_OUT" "$BASE_PASS_T5"
  check "guard did not refuse" hasnot "$CASE_OUT" "LIFECYCLE_DB_GUARD_REFUSED"
  end_case C12 $rc
fi

# ---- C9/C10: each suite run directly, no Docker; bounded 15s by the harness -------------
# run_suite_bounded <outfile> <file> <env assignments...> ; sets SUITE_RC, SUITE_SECS, SUITE_KILLED
run_suite_bounded() {
  local of="$1" suite="$2"; shift 2
  ( cd "$CHECKOUT/shuttle-tracking-backend" && exec env "$@" node "tests/$suite" ) > "$of" 2>&1 &
  local pid=$! s; s=$(now); SUITE_KILLED=0
  while kill -0 $pid 2>/dev/null; do
    if [ $(( $(now) - s )) -ge 15 ]; then SUITE_KILLED=1; kill -KILL $pid 2>/dev/null; break; fi
    sleep 1
  done
  wait $pid 2>/dev/null; SUITE_RC=$?; SUITE_SECS=$(( $(now) - s ))
}
# The suites the CI lifecycle job runs, from the checkout's own script: a suite added there is checked here too (TT-45 retro).
SUITES=$(sed -nE 's#^[[:space:]]*bounded [0-9]+ node tests/([^[:space:]]+\.js)[[:space:]]*$#\1#p' "$CHECKOUT/scripts/ci-lifecycle.sh" 2>/dev/null | tr '\n' ' ')

if wants C9; then
  begin_case C9
  : > "$CASE_DIR/assertions.txt"
  check "suite list read from scripts/ci-lifecycle.sh: ${SUITES:-none}" [ -n "$SUITES" ]
  for f in $SUITES; do
    run_suite_bounded "$CASE_DIR/$f.txt" "$f" DATABASE_URL="postgres://u:p@db.example.invalid:5432/tt_ci" REDIS_URL="redis://redis.example.invalid:6379" LIFECYCLE_DISPOSABLE_DATABASE=tt_ci
    cat "$CASE_DIR/$f.txt" >> "$CASE_OUT"
    echo "$f rc=$SUITE_RC secs=$SUITE_SECS killed=$SUITE_KILLED" >> "$CASE_OUT"
    check "$f: not killed by the 15s bound" [ $SUITE_KILLED -eq 0 ]
    check "$f: exit non-zero" [ $SUITE_RC -ne 0 ]
    check "$f: finished within 15s" [ $SUITE_SECS -le 15 ]
    check "$f: LIFECYCLE_DB_GUARD_REFUSED printed" has "$CASE_DIR/$f.txt" "LIFECYCLE_DB_GUARD_REFUSED"
    check "$f: no dependency.redis_failed" hasnot "$CASE_DIR/$f.txt" "dependency.redis_failed"
    check "$f: no pass line" hasnot "$CASE_DIR/$f.txt" " passed"
  done
  end_case C9 0
fi

if wants C10; then
  begin_case C10
  : > "$CASE_DIR/assertions.txt"
  check "suite list read from scripts/ci-lifecycle.sh: ${SUITES:-none}" [ -n "$SUITES" ]
  for f in $SUITES; do
    run_suite_bounded "$CASE_DIR/$f.txt" "$f" DATABASE_URL="postgres://u:p@localhost:1/tt_ci" REDIS_URL="redis://localhost:1" LIFECYCLE_DISPOSABLE_DATABASE=tt_ci_other
    cat "$CASE_DIR/$f.txt" >> "$CASE_OUT"
    echo "$f rc=$SUITE_RC secs=$SUITE_SECS killed=$SUITE_KILLED" >> "$CASE_OUT"
    check "$f: not killed by the 15s bound" [ $SUITE_KILLED -eq 0 ]
    check "$f: exit non-zero" [ $SUITE_RC -ne 0 ]
    check "$f: LIFECYCLE_DB_GUARD_REFUSED printed" has "$CASE_DIR/$f.txt" "LIFECYCLE_DB_GUARD_REFUSED"
    check "$f: reason names the consent variable" has "$CASE_DIR/$f.txt" "LIFECYCLE_DISPOSABLE_DATABASE is not set to the DATABASE_URL database name"
    check "$f: no dependency.redis_failed" hasnot "$CASE_DIR/$f.txt" "dependency.redis_failed"
    check "$f: no pass line" hasnot "$CASE_DIR/$f.txt" " passed"
  done
  end_case C10 0
fi

# C13: URL with a trailing space and consent 'tt_ci ' (with the space): the guard trims the URL, so the consent no longer matches.
if wants C13; then
  begin_case C13
  : > "$CASE_DIR/assertions.txt"
  CLOSED13=$(free_port)
  check "suite list read from scripts/ci-lifecycle.sh: ${SUITES:-none}" [ -n "$SUITES" ]
  for f in $SUITES; do
    run_suite_bounded "$CASE_DIR/$f.txt" "$f" DATABASE_URL="postgres://$PGUSER_:$PGPASS_@localhost:$CLOSED13/tt_ci " REDIS_URL="redis://localhost:$CLOSED13" "LIFECYCLE_DISPOSABLE_DATABASE=tt_ci "
    cat "$CASE_DIR/$f.txt" >> "$CASE_OUT"
    echo "$f rc=$SUITE_RC secs=$SUITE_SECS killed=$SUITE_KILLED" >> "$CASE_OUT"
    check "$f: not killed by the 15s bound" [ $SUITE_KILLED -eq 0 ]
    check "$f: exit non-zero" [ $SUITE_RC -ne 0 ]
    check "$f: finished within 15s" [ $SUITE_SECS -le 15 ]
    check "$f: LIFECYCLE_DB_GUARD_REFUSED printed" has "$CASE_DIR/$f.txt" "LIFECYCLE_DB_GUARD_REFUSED"
    check "$f: reason names the consent variable" has "$CASE_DIR/$f.txt" "LIFECYCLE_DISPOSABLE_DATABASE is not set to the DATABASE_URL database name"
    check "$f: no connection attempt (no dependency.redis_failed / ECONNREFUSED / P1001)" sh -c '! grep -Eq "dependency.redis_failed|ECONNREFUSED|P1001" "$1"' _ "$CASE_DIR/$f.txt"
    check "$f: no pass line" hasnot "$CASE_DIR/$f.txt" " passed"
    check "$f: no credentials in output" sh -c '! grep -Fq -e "$2" -e "$3" "$1"' _ "$CASE_DIR/$f.txt" "$PGPASS_" "$PGUSER_:"
  done
  end_case C13 0
fi

echo "passed=$PASSN failed=$FAILN (details: $OUT/<case>/assertions.txt)"
[ $FAILN -eq 0 ]

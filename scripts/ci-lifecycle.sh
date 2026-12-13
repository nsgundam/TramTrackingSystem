#!/usr/bin/env bash
set -euo pipefail

repo_root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
backend="$repo_root/shuttle-tracking-backend"

: "${DATABASE_URL:?DATABASE_URL is required (Postgres/PostGIS connection string)}"
: "${REDIS_URL:?REDIS_URL is required (Redis connection string)}"

bounded() {
  local seconds="$1"
  shift
  if command -v timeout >/dev/null 2>&1; then
    timeout "$seconds" "$@"
  elif command -v gtimeout >/dev/null 2>&1; then
    gtimeout "$seconds" "$@"
  else
    "$@"
  fi
}

cd "$backend"

echo "== Apply migrations =="
bounded 120 npx prisma migrate deploy

echo "== Build backend =="
npm run build

echo "== T5 operations suite =="
bounded 300 node tests/test_t5_operations.js

echo "== T15 tracking lifecycle suite =="
bounded 300 node tests/test_t15_tracking_lifecycle.js

echo "== T16 vehicle state pins =="
bounded 300 node tests/test_t16_vehicle_state_pins.js

echo "== T44 vehicle state gap pins =="
bounded 300 node tests/test_t44_vehicle_state_gap_pins.js

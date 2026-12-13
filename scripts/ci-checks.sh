#!/usr/bin/env bash
set -euo pipefail

repo_root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"

echo "== Backend checks =="
npm --prefix "$repo_root/shuttle-tracking-backend" run check

echo "== Frontend checks =="
npm --prefix "$repo_root/shuttle-tracking-web" run check

echo "== Compose validation =="
docker compose --env-file "$repo_root/env.example" -f "$repo_root/docker-compose.yml" config --quiet
docker compose --env-file "$repo_root/env.production.example" -f "$repo_root/docker-compose.prod.yml" config --quiet

echo "== Production topology contract =="
node "$repo_root/scripts/test-production-topology.mjs"

echo "== Unsafe dynamic logging check =="
bash "$repo_root/scripts/test-unsafe-logging-check.sh"
bash "$repo_root/scripts/check-unsafe-logging.sh"

echo "All CI checks passed."

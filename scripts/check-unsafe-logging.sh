#!/usr/bin/env bash
set -uo pipefail

repo_root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
target="${1:-$repo_root/shuttle-tracking-backend/src}"

pattern='console\.(log|warn|error)\([^)]*(,[[:space:]]*error\b|req\.body|req\.headers|process\.env|REDIS_URL|DATABASE_URL|JWT_SECRET|TTN_WEBHOOK_SECRET|secretHash|rawData)'

# BSD grep exits 1 (no match) for a missing directory when --include is used.
if [ ! -d "$target" ]; then
  echo "Unsafe logging check target is not a directory: $target" >&2
  exit 1
fi

grep -rEn --include='*.ts' --include='*.tsx' -e "$pattern" "$target"
status=$?

case "$status" in
  0)
    echo "Unsafe dynamic logging call found" >&2
    exit 1
    ;;
  1)
    echo "No unsafe dynamic logging found."
    ;;
  *)
    echo "Unsafe logging check could not run (grep exit $status) on $target" >&2
    exit 1
    ;;
esac

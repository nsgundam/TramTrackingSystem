#!/usr/bin/env bash
set -euo pipefail

repo_root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
check="${CHECK_SCRIPT:-$repo_root/scripts/check-unsafe-logging.sh}"
pass_message="No unsafe dynamic logging found."

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

failures=0
total=0
status=0
stdout=""
stderr=""

new_tree() {
  mkdir -p "$work/$1"
  echo "$work/$1"
}

# run_check [-p path-prefix] [args...]: runs the check, capturing exit status, stdout and stderr.
run_check() {
  local prefix="" path_value="$PATH"
  if [ "${1:-}" = "-p" ]; then
    prefix="$2"
    shift 2
    path_value="$prefix:$PATH"
  fi
  status=0
  stdout="$(PATH="$path_value" bash "$check" "$@" 2>"$work/stderr")" || status=$?
  stderr="$(cat "$work/stderr")"
}

fail() {
  echo "FAIL: $1 ($2)" >&2
  failures=$((failures + 1))
}

contains() {
  printf '%s' "$1" | grep -qF -- "$2"
}

expect_pass() {
  total=$((total + 1))
  if [ "$status" -ne 0 ]; then
    fail "$1" "exit $status, expected 0; stderr: $stderr"
  elif [ "$stdout" != "$pass_message" ]; then
    fail "$1" "exit 0 but stdout was: $stdout"
  else
    echo "ok: $1"
  fi
}

# expect_fail <name> <stderr-substring> [stdout-substring...]
expect_fail() {
  local name="$1" diagnostic="$2" needle
  shift 2
  total=$((total + 1))
  if [ "$status" -eq 0 ]; then
    fail "$name" "exit 0, expected non-zero"
  elif contains "$stdout$stderr" "$pass_message"; then
    fail "$name" "printed the pass message"
  elif ! contains "$stderr" "$diagnostic"; then
    fail "$name" "stderr lacks '$diagnostic'; stderr: $stderr"
  else
    for needle in "$@"; do
      if ! contains "$stdout" "$needle"; then
        fail "$name" "stdout lacks '$needle'; stdout: $stdout"
        return
      fi
    done
    echo "ok: $name"
  fi
}

dir="$(new_tree clean)"
printf 'export const x = 1;\n' > "$dir/a.ts"
run_check "$dir"
expect_pass "clean tree passes"

dir="$(new_tree ts-error)"
printf "console.error('x', error);\n" > "$dir/a.ts"
run_check "$dir"
expect_fail "planted console.error('x', error) in .ts fails" \
  "Unsafe dynamic logging call found" "a.ts:1:console.error('x', error);"

dir="$(new_tree tsx-body)"
printf 'console.log(req.body);\n' > "$dir/b.tsx"
run_check "$dir"
expect_fail "planted console.log(req.body) in .tsx fails" \
  "Unsafe dynamic logging call found" "b.tsx:1:console.log(req.body);"

run_check "$work/does-not-exist"
expect_fail "missing target dir fails" "not a directory"

stub="$(new_tree stub-grep-bin)"
printf '#!/bin/sh\nexit 2\n' > "$stub/grep"
chmod +x "$stub/grep"
dir="$(new_tree grep-error)"
printf 'export const x = 1;\n' > "$dir/a.ts"
run_check -p "$stub" "$dir"
expect_fail "grep exit 2 on an existing dir fails" "could not run"

dir="$(new_tree safe)"
printf "console.error('x', err.message);\n" > "$dir/a.ts"
run_check "$dir"
expect_pass "console.error('x', err.message) passes"

dir="$(new_tree js-file)"
printf "console.error('x', error);\n" > "$dir/a.js"
run_check "$dir"
expect_pass "violation in .js file is not scanned"

run_check
expect_pass "default target (real backend src) passes"

if [ "$failures" -ne 0 ]; then
  echo "$failures check(s) failed" >&2
  exit 1
fi
echo "All unsafe-logging check tests passed."
echo "Tests  $total passed ($total)"

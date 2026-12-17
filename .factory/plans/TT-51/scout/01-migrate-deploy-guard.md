# Scout: prior work and current flow for guarding `prisma migrate deploy` in the CI lifecycle path
asked by: TT-51 brief intern-brief-01 | repo: /Users/ns/TramTrackingSystem | commit: f0ab552 (origin/main base; read with git show/grep at that SHA)

Note: PR #28 (origin/factory/TT-50-retro, head 1944929) was also read. Where an answer comes from it, it says so.

## Q1. Print scripts/ci-lifecycle.sh at f0ab552 in full with line numbers. Mark the migrate deploy line(s), the lifecycle suite lines, and every env var it reads or sets (names only).
status: FOUND
evidence:
- scripts/ci-lifecycle.sh:1-23
  ```sh
  1  #!/usr/bin/env bash
  2  set -euo pipefail
  3
  4  repo_root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
  5  backend="$repo_root/shuttle-tracking-backend"
  6
  7  : "${DATABASE_URL:?DATABASE_URL is required (Postgres/PostGIS connection string)}"
  8  : "${REDIS_URL:?REDIS_URL is required (Redis connection string)}"
  9
  10 bounded() {
  11   local seconds="$1"
  12   shift
  13   if command -v timeout >/dev/null 2>&1; then
  14     timeout "$seconds" "$@"
  15   elif command -v gtimeout >/dev/null 2>&1; then
  16     gtimeout "$seconds" "$@"
  17   else
  18     "$@"
  19   fi
  20 }
  21
  22 cd "$backend"
  23
  ```
- scripts/ci-lifecycle.sh:24-40
  ```sh
  24 echo "== Apply migrations =="
  25 bounded 120 npx prisma migrate deploy        <-- MIGRATE DEPLOY
  26
  27 echo "== Build backend =="
  28 npm run build
  29
  30 echo "== T5 operations suite =="
  31 bounded 300 node tests/test_t5_operations.js       <-- SUITE t5
  32
  33 echo "== T15 tracking lifecycle suite =="
  34 bounded 300 node tests/test_t15_tracking_lifecycle.js   <-- SUITE t15
  35
  36 echo "== T16 vehicle state pins =="
  37 bounded 300 node tests/test_t16_vehicle_state_pins.js   <-- SUITE t16
  38
  39 echo "== T44 vehicle state gap pins =="
  40 bounded 300 node tests/test_t44_vehicle_state_gap_pins.js   <-- SUITE t44
  ```
  Env vars read: DATABASE_URL (:7, required-check), REDIS_URL (:8, required-check). Env vars set: none. (Other reads: $0 at :4, and command -v timeout/gtimeout at :13-15, which are not env.)
searched: full file via git show f0ab552:scripts/ci-lifecycle.sh | cat -n

## Q2. Every other place at f0ab552 that runs `prisma migrate deploy` or `migrate deploy`.
status: FOUND
evidence:
- shuttle-tracking-backend/docker-entrypoint.sh:22  `npx prisma migrate deploy` (backend container entrypoint, not a CI path)
- shuttle-tracking-backend/tests/test_t9_runtime_config.js:283  `const migrationIndex = entrypointSource.indexOf('prisma migrate deploy');` (test reads the entrypoint text; not a run)
- .factory/e2e/ci-lifecycle/run.sh:36 (comment), :40 (comment), :348 `npx prisma migrate deploy` (in a subshell), :420 `npx prisma migrate deploy` (in a subshell), :460 and :463 `npx prisma migrate deploy` (worktree build), :502 `npx prisma migrate deploy` with DATABASE_URL set (case C12)
- docs/testing/ci-checks.md:33 (prose: "runs `scripts/ci-lifecycle.sh`: `prisma migrate deploy`, the backend build, and the")
- docs/operations/university-server-network-handoff.md:140 (prose), :199 `docker compose ... run --rm --no-deps --entrypoint npx backend prisma migrate deploy` (documented production-operations command)
- shuttle-tracking-backend/README.md:55 (prose: production fails closed before `prisma migrate deploy`)
- docs/archive/... (old workflow provenance; not active): agent-change-queue.md:360, audits/specialized/D-008...v2.md:86, project-knowledge-base.md:548, roadmap/master-refactoring-roadmap.md:520, tasks/T7-raw-research-observations.md:331, tasks/T9-production-topology-origin-handoff.md:163
- Not found at f0ab552: package.json (no `migrate deploy`; script `db:migrate` = `npx prisma migrate dev` at shuttle-tracking-backend/package.json:21, `db:reset` = `npx prisma migrate reset` at :25), .github/workflows/* (only ci.yml calls scripts/ci-lifecycle.sh, see Q4), Dockerfiles (shuttle-tracking-backend/Dockerfile, shuttle-tracking-web/Dockerfile, docker-compose*.yml), .factory/ci.txt.
searched: git grep -n -i 'migrate deploy' f0ab552 (all paths); git grep -n -i 'migrate' f0ab552 -- .factory .github Dockerfile scripts package.json; git ls-tree -r --name-only f0ab552 for Dockerfile/entrypoint/ci.txt names.

## Q3. shuttle-tracking-backend/tests/helpers/disposable-database.js at f0ab552: exports, env vars, invocation, callers.
status: FOUND
evidence:
- shuttle-tracking-backend/tests/helpers/disposable-database.js:24-25
  ```js
  export function assertDisposableDatabase(env = process.env) {
    const connectionString = env.DATABASE_URL?.trim();
  ```
  Only export: `assertDisposableDatabase` (:24). No default export.
- Env vars: DATABASE_URL (:25); consent var LIFECYCLE_DISPOSABLE_DATABASE via CONSTANT CONSENT_VAR (:5, read :39-40); the whole env object is passed to parseRuntimeConfig(env) (:55), so the runtime parser reads its env too (REDIS_URL etc.).
- Invocation: import only. No CLI entry and no `require.main` check in the file (whole file read, 60 lines). The module is loaded via `import` by the suites and by the guard test.
- Callers (git grep f0ab552):
  - shuttle-tracking-backend/tests/test_t5_operations.js:3 (import), :5 `assertDisposableDatabase();`
  - shuttle-tracking-backend/tests/test_t15_tracking_lifecycle.js:3, :5
  - shuttle-tracking-backend/tests/test_t16_vehicle_state_pins.js:3, :5
  - shuttle-tracking-backend/tests/test_t44_vehicle_state_gap_pins.js:3, :5
  - shuttle-tracking-backend/tests/test_lifecycle_disposable_db_guard.js:108 (dynamic import), :112, :122, :138, :146, :185 (dynamic import of a copy), :249, :261, :271
searched: git grep -n 'disposable-database\|disposableDatabase\|assertDisposableDatabase' f0ab552; git show f0ab552:<file> for the helper.

## Q4. .github/workflows at f0ab552: which job runs scripts/ci-lifecycle.sh, and its DATABASE_URL / consent env (names; host service container or not).
status: FOUND
evidence:
- .github/workflows/ci.yml:37 `lifecycle:` job (only workflow file at f0ab552 is ci.yml; the only caller of scripts/ci-lifecycle.sh)
- .github/workflows/ci.yml:41-63 `services:` with two service containers, both bound to 127.0.0.1 on the runner:
  - postgres (:42) image postgis/postgis:16-3.4-alpine (:43), host port 127.0.0.1:5432 (:49)
  - redis (:55) image redis:alpine (:56), host port 127.0.0.1:6379 (:58)
- .github/workflows/ci.yml:65-68 job-level `env:` with names DATABASE_URL (:66, value is a loopback URL pointing at the postgres service on localhost; value not quoted here because it contains test credentials), REDIS_URL (:67, localhost), LIFECYCLE_DISPOSABLE_DATABASE (:68, consent set to the CI database name).
- .github/workflows/ci.yml:82-83 step `Run lifecycle integration suites`: `run: bash scripts/ci-lifecycle.sh`
searched: git ls-tree -r --name-only f0ab552 .github/workflows; git grep -n 'ci-lifecycle\|DATABASE_URL\|REDIS_URL\|services:\|image:\|CONSENT\|consent\|DISPOSABLE\|disposable' f0ab552 -- .github/workflows

## Q5. Prior work: git log, gh PR search, enx-kb.
status: PARTIAL (git and gh hits found; enx-kb returned nothing for both queries)
evidence (git log --all -i, subject and date):
- --grep='migrate deploy' (1 hit): 47c5393 2026-12-13 chore(ci): add lifecycle job for DB/Redis integration suites
- --grep='TRA-1' (0 hits)
- --grep='disposable' (8 hits): 357cd36 2026-12-13 fix(tests): refuse non-disposable databases in lifecycle suites; 6af416f 2026-12-13 fix(tests): refuse non-disposable databases in lifecycle suites (#16); c13e29d 2026-12-13 ci(lifecycle): run TT-44 gap pins under the disposable-DB guard; fa69b54 2026-12-13 ci(lifecycle): run TT-44 gap pins under the disposable-DB guard (#19); e9cfc92 2026-12-14 fix(tests): make the disposable-DB guard agree with runtime parsing; 3d09b7c 2026-12-14 Merge pull request #20; eaa8dc0 2026-12-14 test(ci): derive lifecycle guard suites from ci-lifecycle.sh; 4d5a456 2026-07-29 chore: update audit baselines ... T7 disposable research scope (matches the word only; unrelated)
- gh pr list --search 'migrate' (4): #13 2026-12-13 chore(ci): add lifecycle job for DB/Redis integration suites (MERGED); #26 2026-12-14 test(guard): refuse DATABASE_URLs runtime rejects and pin the dev-fallback consent (TT-50) (MERGED); #20 2026-12-14 fix(tests): make the disposable-DB guard agree with runtime parsing (MERGED); #16 2026-12-13 fix(tests): refuse non-disposable databases in lifecycle suites (MERGED)
- gh pr list --search 'disposable' (13): #16 2026-12-13 refuse non-disposable databases (MERGED); #20 2026-12-14 make the guard agree with runtime parsing (MERGED); #28 2026-12-14 docs(factory): TT-50 retro card, guard rule, lesson and journey gotcha (OPEN); #19 2026-12-13 run TT-44 gap pins under the guard (MERGED); #22 2026-12-14 derive lifecycle guard suites from ci-lifecycle.sh (MERGED); #25 2026-12-14 docs(factory): record TT-48 guard suites from ci-lifecycle.sh (MERGED); #26 2026-12-14 test(guard): refuse DATABASE_URLs runtime rejects (TT-50) (MERGED); #13 2026-12-13 add lifecycle job (MERGED); #14 2026-12-13 pin vehicle-state decisions with lifecycle characterization tests (MERGED); #17 2026-12-13 move checkout and setup-node to v7 (MERGED); #18 2026-12-13 decide vehicle state in one module (MERGED); #24 2026-12-14 pick the same source on ingest and refresh when priorities tie (MERGED); #9 2026-11-08 require Socket.IO transport for ESP32 senders (MERGED)
- enx-kb find migrate deploy guard: "nothing found; try other words (Thai and English), or --body" (NOT_FOUND)
- enx-kb find prisma migrate disposable: "nothing found; try other words (Thai and English), or --body" (NOT_FOUND)
searched: git log --all -i --grep=... --format='%h %ad %s' --date=short; gh pr list --repo nsgundam/TramTrackingSystem --state all --search 'migrate' | 'disposable'; ~/enacex/bin/enx-kb find ...

## Q6. Verbatim sentences under .factory/ (features/, lessons/, tickets/, verify/journeys/, PROFILE.md, BOUNDARY.md) that mention migrate deploy or "migrate", at f0ab552 (and PR #28 files).
status: FOUND
evidence:
- .factory/tickets/TRA-1-lifecycle-disposable-db-guard.md:12 (sentence): "Still unguarded: tests/test_pipeline.js and the `prisma migrate deploy` step of scripts/ci-lifecycle.sh."
- .factory/tickets/TT-04-ci-lifecycle-job.md:10 (sentence): "Decision: a second `lifecycle` job in .github/workflows/ci.yml with postgis/postgis:16-3.4-alpine and redis:alpine service containers (ports bound to 127.0.0.1, fixed test-only creds, no secrets), calling scripts/ci-lifecycle.sh (prisma migrate deploy, build, both suites, each bounded by GNU timeout on the runner)."
- .factory/verify/journeys/ci-lifecycle.md:39 (table row C11): "(Docker, opt-in `--with-c11`) TT-44 U0 gap pins: `tests/test_t44_vehicle_state_gap_pins.js` passes on a base worktree fixed at ddc7472 (own npm ci, prisma generate, migrate deploy, build; the file is copied from the checkout) and on the checkout, each on its own DB; t16 unchanged vs merge-base with origin/main. Run alone: `enx-lock db -- run.sh --out DIR --with-c11 <checkout> C11`"
- .factory/verify/journeys/ci-lifecycle.md:40 (table row C12): "(Docker) fresh loopback DB, DATABASE_URL = normal URL + one trailing space, consent = db name without the space: `prisma migrate deploy` with the normal URL, then only test_t5_operations.js: exit 0, T5 pass line, no `LIFECYCLE_DB_GUARD_REFUSED` (guard trims the URL like runtime config)"
- .factory/verify/journeys/ci-lifecycle.md:28-29, :31 mention "migrations" (C1/C2/C4 row text); quote not repeated.
- .factory/PROFILE.md:20 (placeholder text): "<paths or modules whose change makes a ticket HIGH, and why (money, auth, personal data, migrations, external API).>"
- .factory/features/ and .factory/lessons/: no match for "migrat" at f0ab552.
- .factory/BOUNDARY.md: exists; no match for "migrat" at f0ab552.
- PR #28 (origin/factory/TT-50-retro, head 1944929): git diff f0ab552 origin/factory/TT-50-retro over features/, lessons/, tickets/, verify/, PROFILE.md, BOUNDARY.md adds or removes no line matching "migrat". Its ticket TT-50 text (plans/) is the same as at base.
- Outside the listed folders (for reference, .factory/plans/TT-50/): ticket.md:20, :41, :56, :70, :95; decisions.tsv:5; verdicts/V2-b90b30b0.md:37; these mention the unguarded migrate step.
searched: git grep -n -i 'migrat' f0ab552 -- .factory ; git grep -n -i 'migrat' f0ab552 -- .factory/features .factory/lessons .factory/BOUNDARY.md .factory/PROFILE.md; git diff f0ab552 origin/factory/TT-50-retro -- <listed folders> | grep -i migrat (empty)

## Q7. Does the ci-lifecycle e2e harness or the guard test already execute or parse scripts/ci-lifecycle.sh? Quote the reading lines.
status: FOUND
evidence:
- shuttle-tracking-backend/tests/test_lifecycle_disposable_db_guard.js:10 `const CI_SCRIPT = '../scripts/ci-lifecycle.sh';`
  :11-14 parses it:
  ```js
  const SUITES = [...new Set(
    [...readFileSync(new URL(CI_SCRIPT, backendUrl), 'utf8')
      .matchAll(/\bnode\s+(tests\/[\w.-]+\.js)\b/g)].map((match) => match[1]),
  )];
  ```
  :15 asserts the list is non-empty; :17 asserts each listed suite file exists; :19 logs the list. :226 is a comment only, not a read.
- .factory/e2e/ci-lifecycle/run.sh:78 `[ -f "$CHECKOUT/scripts/ci-lifecycle.sh" ] || { echo "no scripts/ci-lifecycle.sh in $CHECKOUT" >&2; exit 2; }` (existence check)
- .factory/e2e/ci-lifecycle/run.sh:525 parses it:
  `SUITES=$(sed -nE 's#^[[:space:]]*bounded [0-9]+ node tests/([^[:space:]]+\.js)[[:space:]]*$#\1#p' "$CHECKOUT/scripts/ci-lifecycle.sh" 2>/dev/null | tr '\n' ' ')`
  :530, :548, :568 assert that suite list is non-empty.
- .factory/e2e/ci-lifecycle/run.sh also executes it (bash scripts/ci-lifecycle.sh) at :169, :191-192, :232, :244, :258, :484.
searched: git grep -n 'ci-lifecycle' f0ab552; git show f0ab552:.factory/e2e/ci-lifecycle/run.sh and the guard test head.

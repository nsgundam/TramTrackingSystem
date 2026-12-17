---
title: Lifecycle test suites run only on a named disposable loopback database
answers: When do the DB/Redis lifecycle suites (T5, T15, T16, T44) refuse to run, and what must I set to run them locally?
tags: [tests, lifecycle, database, disposable, guard, safety, loopback, LIFECYCLE_DISPOSABLE_DATABASE, consent]
repo: TramTrackingSystem
updated: 2026-12-17
---
Rules this feature follows now, one bullet each.
- tests/test_t5_operations.js, test_t15_tracking_lifecycle.js and test_t16_vehicle_state_pins.js exit non-zero, before connecting to the DB or Redis, unless the DATABASE_URL host (as pg resolves it) is loopback AND LIFECYCLE_DISPOSABLE_DATABASE equals the database name pg selects. The refusal carries the marker LIFECYCLE_DB_GUARD_REFUSED and no credentials. (the user, from the TT-04/TT-06 retros; mechanism a PM choice accepted at PR review; [[TRA-1-lifecycle-disposable-db-guard]], PR #16)
  Enforced in test:boundaries and by kit harness cases C8, C9, C10.
  enforced by: shuttle-tracking-backend/tests/test_lifecycle_disposable_db_guard.js
  enforced by: e2e/ci-lifecycle/run.sh
- tests/test_t44_vehicle_state_gap_pins.js is a guarded lifecycle suite too: it calls assertDisposableDatabase() before any dist/ import, and scripts/ci-lifecycle.sh runs t5, t15, t16 and t44 in that order. (the user, TT-45 Q1 option 1; [[TT-45-ci-lifecycle-t44-gap-pins]], PR #19)
  SUITES in the guard test comes from scripts/ci-lifecycle.sh, so it includes t44; harness C8-C10 apply.
  enforced by: shuttle-tracking-backend/tests/test_lifecycle_disposable_db_guard.js
  enforced by: e2e/ci-lifecycle/run.sh
- The guard reads DATABASE_URL trimmed, exactly as src/config/runtime.ts value() does, then resolves host and database with pg. A trailing or leading space or newline no longer changes the database name the guard compares with LIFECYCLE_DISPOSABLE_DATABASE. A blank DATABASE_URL is still refused, even though runtime would fall back to its development default (explicit consent rule). (the user, TRA-1 retro proposal P1 approved as TT-46; mechanism a PM choice accepted at merge; [[TT-46-disposable-db-guard-agrees-with-runtime]], PR #20)
  Differential table in the guard test vs dist parseRuntimeConfig + pg; kit harness C12 (trailing-space URL, consent without space: suite runs) and C13 (consent with the space: all four suites refused).
  enforced by: shuttle-tracking-backend/tests/test_lifecycle_disposable_db_guard.js
  enforced by: e2e/ci-lifecycle/run.sh
- The guard test takes its suite list from scripts/ci-lifecycle.sh (every `node tests/<file>.js`, any spacing). A suite CI runs that does not refuse a non-disposable DB fails backend `npm run check`, and an empty or broken list fails closed. (the user, TT-45 retro item 1; [[TT-48-guard-suites-from-ci-script]], PR #22)
  enforced by: shuttle-tracking-backend/tests/test_lifecycle_disposable_db_guard.js
- The guard also refuses any env that runtime parseRuntimeConfig rejects (DATABASE_URL forms runtime refuses included), naming the rejected field (never its value). After the pg host/consent checks it loads dist/config/runtime.js lazily; when it cannot load it, the guard refuses and names why. A blank or missing DATABASE_URL is refused even with consent shuttle_tracking (the runtime dev fallback name). (the user, TT-50 D1; [[TT-50-guard-refuses-runtime-rejected-urls]], PR #26)
  enforced by: shuttle-tracking-backend/tests/test_lifecycle_disposable_db_guard.js
- scripts/ci-lifecycle.sh runs the guard CLI (with dotenv) after the build and before `prisma migrate deploy`; refused means non-zero and no migrate. Unguarded: docker-entrypoint.sh and the harness's own migrate calls. (PM call, user B1; [[TT-51-guard-before-migrate-deploy]])
  enforced by: shuttle-tracking-backend/tests/test_lifecycle_disposable_db_guard.js
  enforced by: e2e/ci-lifecycle/run.sh

To run locally: point DATABASE_URL at a throwaway local DB and set LIFECYCLE_DISPOSABLE_DATABASE=<that db name>. CI's lifecycle job sets tt_ci. How the guard parses the URL: [[safety-guard-uses-consumer-parser]].

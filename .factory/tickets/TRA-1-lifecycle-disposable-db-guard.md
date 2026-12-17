---
title: TRA-1 lifecycle suites refuse non-disposable databases
answers: Why do t5/t15/t16 refuse to run against my DB, and how do I run them locally?
tags: [tests, lifecycle, ci, database, guard, disposable, safety]
repo: TramTrackingSystem
updated: 2026-12-13
date: 2026-12-13
---
Problem: the lifecycle suites (t5 operations, t15 tracking lifecycle, t16 vehicle-state pins) checked only that DATABASE_URL and REDIS_URL exist, and `dotenv/config` loads `.env`. A local `npm run test:operations` etc. could therefore run against the dev DB, and t15's autoCloseInactiveTrips and t16's sweepSourceHealth act on every row (TT-04/TT-06 retros).
Decision: a shared guard, shuttle-tracking-backend/tests/helpers/disposable-database.js, called before any dist/ import. It resolves host and database through `pg` (as the runtime does), then refuses (marker LIFECYCLE_DB_GUARD_REFUSED) unless the host is loopback (localhost, ::1, valid 127.x.y.z; no socket paths) AND LIFECYCLE_DISPOSABLE_DATABASE equals the database name. The CI lifecycle job sets LIFECYCLE_DISPOSABLE_DATABASE: tt_ci. Not taken: loopback alone (the dev DB in .env.example is loopback too); a bare =1 flag (it would bless whatever DB .env names).
Changed: tests and CI env only; feature [[lifecycle-suites-disposable-database]]. PR https://github.com/nsgundam/TramTrackingSystem/pull/16 (merged 6af416f). Links [[TT-04-ci-lifecycle-job]], [[TT-06-vehicle-state-characterization-pins]].
Lesson: V2 found that the first guard parsed the URL with `new URL`, while pg honours `?host=` (e.g. Cloud SQL socket URLs) and does not decode `%2F`; see [[safety-guard-uses-consumer-parser]]. Known gap: runtime.ts trims DATABASE_URL and the guard does not (synthetic only, host still loopback). Still unguarded: tests/test_pipeline.js and the `prisma migrate deploy` step of scripts/ci-lifecycle.sh. Kit harness e2e/ci-lifecycle/run.sh passes consent in C1/C2/C3/C7 and adds C8 (no consent → refused, 0 rows), C9 (remote host → refused, no Docker), C10 (consent names another DB → refused, no Docker).
Superseded in part 2026-12-17 by [[TT-51-guard-before-migrate-deploy]] (user B1): scripts/ci-lifecycle.sh now runs the guard before prisma migrate deploy; tests/test_pipeline.js stays unguarded.

Read ~/enacex/core/worker.md before anything else.
Role: dev
Ticket: /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/ticket.md   Design: none
Code map: /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/scout/01-migrate-deploy-guard.md. Start there; read every file yourself before you change it.
Unit: U1 (bug fix): scripts/ci-lifecycle.sh runs the disposable-DB guard after the build and before `npx prisma migrate deploy`, so a refused DATABASE_URL never reaches migrate. Harness cases C5 and C8 get their expected results updated to the new order.
Base: fix/tt-51-guard-migrate-deploy@8f41b5c. Work in the worktree /Users/ns/TramTrackingSystem-wt/tt-51 on that branch (already checked out, upstream unset; never push). Commit locally as you go, and commit the ticket folder .factory/plans/TT-51/ with your first commit.

Approved shape (do not redesign; report DESIGN_WRONG if it cannot work):
- Order in scripts/ci-lifecycle.sh: existing DATABASE_URL/REDIS_URL checks -> `npm run build` -> guard -> `npx prisma migrate deploy` -> the 4 suites unchanged.
- Guard = a thin CLI entry (e.g. shuttle-tracking-backend/tests/helpers/assert-disposable-database.js or similar) that calls the existing `assertDisposableDatabase(process.env)` from tests/helpers/disposable-database.js, prints the guard error message on refusal and exits non-zero. No second validation logic; do not change assertDisposableDatabase's rules. Output never contains the URL or credentials.
- The guard line in ci-lifecycle.sh must NOT match the harness sed at .factory/e2e/ci-lifecycle/run.sh:525 (`bounded <n> node tests/<x>.js`) nor the guard test regex `\bnode\s+(tests\/[\w.-]+\.js)`; the derived suite list stays exactly t5, t15, t16, t44.
- Harness edits (D2=1), ONLY these: C8 (run.sh ~:484-495) now expects refusal before migrate: exit != 0, marker LIFECYCLE_DB_GUARD_REFUSED, no "== Apply migrations ==" line, no suite started, and psql read-back shows table `_prisma_migrations` does not exist in db c8 (replace the T5_ row count, which needs the tables). C5 (~:257) adds LIFECYCLE_DISPOSABLE_DATABASE=tt_ci so it still reaches migrate and its existing P1001 / 60 s bound assertions stay. Update the C5/C8 rows in .factory/verify/journeys/ci-lifecycle.md and the C8 help line near run.sh:30 to match. Do not add a guard around the harness's own `prisma migrate deploy` calls (later ticket).
- docker-entrypoint.sh is out of scope.

Steps for this unit:
1. Write the failing test first in shuttle-tracking-backend/tests/test_lifecycle_disposable_db_guard.js (the existing guard test, run as `node tests/test_lifecycle_disposable_db_guard.js` from shuttle-tracking-backend): run `bash scripts/ci-lifecycle.sh` in a temp dir setup with `npx` and `npm` stubbed on PATH (stubs append their argv to a log file and exit 0; real `node` stays, the CLI guard must really run; the build stub must leave whatever the guard needs to load dist/config/runtime.js; if the guard needs a real build, run the real build once in the test setup or make the npm stub call the real one, your choice, explain it). Cases: (a) non-loopback host + matching consent, (b) loopback + consent unset -> exit != 0, marker in output, log has no `prisma migrate deploy`, no credential substring in output; (c) loopback + matching consent -> log has `prisma migrate deploy` exactly once, and the guard ran before it. Commit the test alone; run it on that commit and keep the failing output (red on the assertion that migrate was called, not a setup error).
2. Implement the approved shape, commit; test green.
3. Mutants (copies or temporary edits, never committed): M1 guard line deleted from ci-lifecycle.sh, M2 guard line moved below migrate -> the new test fails on each. Save outputs.
4. Prove the suite list: print the guard test's derived SUITES and the harness sed output on the head script; both exactly t5 t15 t16 t44.
5. Simplify pass (dev contract step 3), commit.
6. V1: enx-ci on the committed head as worker.md says. Docker harness V3 is not yours; the PM runs it.

Done when: the new test fails on the test-only commit on the migrate-called assertion (quote that line) and passes on head; M1 and M2 fail it; existing guard test cases all still pass; enx-ci green on head.
no-differential: already accepted by the PM for Prisma as consumer (it resolves the URL only inside a live connect); do not build a Prisma differential.
Evidence: write it under /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/U1/ (pm-repro-base.txt is the PM's; leave it), one-line caption per file: base-red.txt, head-green.txt, M1.txt, M2.txt, suites.txt, enx-ci.txt.
Findings to fix: none
Your contract is ~/enacex/contracts/dev.md (worker.md routes you there by the Role line). This brief is the whole bar.
Reply in at most 10 lines: status, head SHA, file paths. Details go in files.

---
title: TT-45 CI lifecycle job runs the TT-44 gap pins under the disposable-DB guard
answers: Does CI run test_t44_vehicle_state_gap_pins.js, and is it guarded like the other lifecycle suites?
tags: [ci, lifecycle, gap-pins, vehicle-state, guard, disposable, tests]
repo: TramTrackingSystem
updated: 2026-12-14
date: 2026-12-13
---
Problem: TT-44 added the t44 gap pins but left the CI line to a follow-up; t44 had also been written alongside TRA-1 and never got assertDisposableDatabase(), so it could run against any DB.
Decision: the user chose to add the guard in the same ticket (3 lines like t16, plus t44 in SUITES of the guard test) rather than a separate follow-up. scripts/ci-lifecycle.sh runs t44 after t16 with bounded 300.
Changed: [[lifecycle-suites-disposable-database]], [[TT-44-vehicle-state-decision-module]], PR https://github.com/nsgundam/TramTrackingSystem/pull/19
Lesson: a new DB-mutating suite must call assertDisposableDatabase() and be listed in SUITES of tests/test_lifecycle_disposable_db_guard.js; nothing checks this automatically yet (SUITES is a hand list). Superseded 2026-12-14 by [[TT-48-guard-suites-from-ci-script]]: SUITES now comes from scripts/ci-lifecycle.sh, so a CI suite without the guard fails backend `npm run check`.

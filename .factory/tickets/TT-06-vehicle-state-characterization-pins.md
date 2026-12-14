---
title: TT-06 vehicle-state characterization pins (test_t16)
answers: Where is today's vehicle public-state behaviour pinned, and how does the suite control time without touching src?
tags: [tests, vehicle-state, canonical-state, lifecycle, characterization, stale, silence, timeline]
repo: TramTrackingSystem
updated: 2026-12-13
date: 2026-12-13
---
Problem: the three places that decide a vehicle's public state (ingest evaluateCanonicalLocation, refreshCanonicalState, sweepSourceHealth + autoCloseInactiveTrips) had no executing CI test; test_t6 only regex-matched source text.
Decision: a DB+Redis suite tests/test_t16_vehicle_state_pins.js in the CI lifecycle job (after t15). It pins serviceState, reasonCode, sourceId/sourceType and last-known location for 8 table cases through ingest and refresh, plus the silence timeline +31 s / +5 min (sweep before and after the stale mark) / +14 min / +15 min. Time is controlled by backdating stored inputs (Redis observation timestamps, trip lastTripActivityAt), not an injectable clock, because src had to stay untouched. Expected values are literals so a changed constant turns it red. Not taken: fake timers (plain node runner, `new Date()` not covered by a Date.now override), editing src to inject a clock.
Changed: tests and CI only, no feature rule changed; [[TT-04-ci-lifecycle-job]] job now runs t5, t15, t16. PR https://github.com/nsgundam/TramTrackingSystem/pull/14 (merged e68273b).
Lesson: compare whole published state objects, not picked fields: V2 found the timeline let a lost sourceId/sourceType pass. Mutation proof (sort inverted, each timeout changed, source nulled) lives in the kit harness e2e/ci-lifecycle run.sh case C7 (enx-lock db). `unknown/DEPENDENCY_UNAVAILABLE` for an unknown source type is unreachable through a real row: tracking_sources_type_check allows only mobile/lorawan/esp32/simulator. Divergences pinned as "current behaviour, see TT-10" are the input to TT-44/TT-10.

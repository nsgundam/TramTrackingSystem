---
title: Vehicle-state decision lives in one module
answers: Where is a vehicle's public state (serviceState, reasonCode, selected source, last-known location) decided, and what must a change keep?
tags: [vehicle-state, canonical-state, decideVehicleState, selectFreshSource, freshness, SOURCE_FRESHNESS_WINDOW_MS, source-type, tie-break, ingest, refresh, sweep]
repo: TramTrackingSystem
updated: 2026-12-14
---
Business rules this feature follows now, one bullet each:
- Every vehicle public-state decision (serviceState, reasonCode, selected source, last-known location) is made by decideVehicleState plus selectFreshSource in shuttle-tracking-backend/src/services/canonical-state.service.ts. The freshness window is the one constant SOURCE_FRESHNESS_WINDOW_MS (30 s). Source types come only from src/types/tracking-source.ts. (the owner, TT-44 design approval 2026-12-13, [[TT-44-vehicle-state-decision-module]])
  Runs in: test_vehicle_state_decision.js in npm run check; t44 in kit ci-lifecycle C11 until scripts/ci-lifecycle.sh runs it; kit C7 mutations a,b,d,e,f,g.
  enforced by: shuttle-tracking-backend/tests/test_vehicle_state_decision.js
  enforced by: shuttle-tracking-backend/tests/test_t16_vehicle_state_pins.js
  enforced by: shuttle-tracking-backend/tests/test_t44_vehicle_state_gap_pins.js
  enforced by: e2e/ci-lifecycle/run.sh
- Ingest and refresh order sources with one comparator, `compareSourcesForSelection` (priority ascending, then id in plain code-unit order, independent of the database collation), so equal-priority sources resolve to the same source on both paths. (the owner, TT-49 2026-12-14, [[TT-49-source-tie-break-one-comparator]])
  enforced by: shuttle-tracking-backend/tests/test_t16_vehicle_state_pins.js
  enforced by: shuttle-tracking-backend/tests/test_t44_vehicle_state_gap_pins.js
  enforced by: shuttle-tracking-backend/tests/test_vehicle_state_decision.js

Related: what each state looks like when sources go silent in [[vehicle-public-state-sources-silent]].

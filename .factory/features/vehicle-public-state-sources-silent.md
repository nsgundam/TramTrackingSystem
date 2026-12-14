---
title: Vehicle public state when sources go silent (current behaviour)
answers: What public state does a vehicle show when its tracking sources go stale or offline, or its trip goes inactive?
tags: [vehicle-state, stale, offline, silent, inactivity, sweep, source-health, ALL_SOURCES_STALE, SOURCE_OFFLINE, no_service]
repo: TramTrackingSystem
updated: 2026-12-13
---
Business rules this feature follows now, one bullet each. As the code behaves on 2026-12-13: pinned, not yet a product decision; TT-10 will change it. The pins run in the CI lifecycle job. Who decided: nobody, recorded as found ([[TT-06-vehicle-state-characterization-pins]]).
Status: current behaviour baseline for TT-10, kept by the user's decision (TT-06 retro, 2026-12-13); do not delete it.
- A source is fresh for 30 s. With none fresh: ingest publishes stale/ALL_SOURCES_STALE naming the top source; refresh publishes stale/ALL_SOURCES_STALE (snapshot exists) or no_service/SOURCE_OFFLINE (no snapshot) or no_service/NO_ACTIVE_SOURCE (0 sources). (nobody, [[TT-06-vehicle-state-characterization-pins]])
  enforced by: shuttle-tracking-backend/tests/test_t16_vehicle_state_pins.js
- Refresh orders sources by priority then id; stale or assignment-mismatched snapshots are skipped. (nobody, [[TT-06-vehicle-state-characterization-pins]])
  enforced by: shuttle-tracking-backend/tests/test_t16_vehicle_state_pins.js
- Sweep every 10 s: the first sweep that sees all sources non-online publishes once; if all are offline (5 min) it is no_service/SOURCE_OFFLINE and the last known location is dropped, if only stale it is stale/ALL_SOURCES_STALE and the location is kept. The result at 5 min depends on whether a sweep already marked the vehicle stale. (nobody, [[TT-06-vehicle-state-characterization-pins]])
  enforced by: shuttle-tracking-backend/tests/test_t16_vehicle_state_pins.js
- At 15 min of trip inactivity the trip is closed aborted/inactivity_timeout, the vehicle set inactive, state no_service/NO_ACTIVE_TRIP. A silent in-service tram therefore shows as out of service (contradicts decision D1(a); D1 is from the 2026-12-12 TramTrackingSystem analysis: lost signal while in service and out of service at the depot are two different cases). (nobody, [[TT-06-vehicle-state-characterization-pins]])
  enforced by: shuttle-tracking-backend/tests/test_t16_vehicle_state_pins.js

Related: trip-end publishing in [[trip-end-published-state]]. Where the decision is made: [[vehicle-state-decision]].

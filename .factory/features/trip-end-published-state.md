---
title: Published vehicle state after a trip ends
answers: What vehicle state is published when a sender ends a trip, a heartbeat closes it for inactivity, or an already-ended trip is ended again?
tags: [trip-end, end-trip, heartbeat, inactivity, vehicle-state, canonical-state, no_service, idempotent]
repo: TramTrackingSystem
updated: 2026-12-13
---
Business rules this feature follows now, one bullet each. All enforced by cases D1-D5 in the CI lifecycle job.
- After a sender ends a trip or a heartbeat closes it for inactivity, the published vehicle state is derived from current truth (`refreshCanonicalState`). (the owner, [[TT-19-trip-end-publishes-current-vehicle-state]], PR #15)
  enforced by: shuttle-tracking-backend/tests/test_t15_tracking_lifecycle.js
- Re-ending an already-ended trip never changes the published state of a vehicle live on a newer trip. (the owner, [[TT-19-trip-end-publishes-current-vehicle-state]])
  enforced by: shuttle-tracking-backend/tests/test_t15_tracking_lifecycle.js
- If the refresh fails after this call closed a trip, the state becomes unknown/DEPENDENCY_UNAVAILABLE; on an idempotent re-end a failure publishes nothing. (the owner, [[TT-19-trip-end-publishes-current-vehicle-state]])
  enforced by: shuttle-tracking-backend/tests/test_t15_tracking_lifecycle.js

How to test it: [[canonical-state-test-observation]].

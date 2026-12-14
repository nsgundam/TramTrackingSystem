---
title: TT-19 trip end publishes current vehicle state
answers: Why did re-ending an old trip broadcast no_service for a live vehicle, and how is trip-end state now published?
tags: [trip-end, endTrip, heartbeatTrip, vehicle-state, canonical-state, no_service, idempotent, refreshCanonicalState]
repo: TramTrackingSystem
updated: 2026-12-13
date: 2026-12-13
---
Problem: endTrip/heartbeatTrip hard-coded a no_service/NO_ACTIVE_TRIP publish, so re-ending an old trip (endOperationalTrip idempotent) broadcast no_service for a vehicle live on a newer trip.
Decision: publish from refreshCanonicalState; fall back to unknown/DEPENDENCY_UNAVAILABLE only when this call closed a trip (real end, heartbeat inactivity close); an idempotent re-end refreshes and swallows a failure. Not taken: skipping the refresh on idempotent ends (the retry heals a lost publish); fixing the canonical read-then-write race (deferred: every refreshCanonicalState caller has it, needs canonical-state.service change).
Changed: [[trip-end-published-state]]. PR https://github.com/nsgundam/TramTrackingSystem/pull/15 (merged ddc7472).
Lesson: tests of published vehicle state must read the stored Redis key or a capturing publisher, not getCanonicalStateForVehicle (it refreshes on a tripId mismatch and hides the bug). See [[canonical-state-test-observation]].

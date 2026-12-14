---
title: Observe published vehicle state from the stored Redis key, not getCanonicalStateForVehicle
answers: How should a test assert the vehicle state riders were sent, without the read path hiding a wrong publish?
tags: [tests, canonical-state, vehicle-state, redis, publisher, controller-tests, lifecycle]
repo: TramTrackingSystem
updated: 2026-12-13
---
To assert what riders were sent, read Redis key `canonical:state:vehicle:<vehicleId>` and install a capturing publisher with `configureCanonicalStatePublisher`. `getCanonicalStateForVehicle` refreshes whenever the stored tripId differs from the active trip, so it silently corrects a wrong publish and a test through it stays green on the bug.

Controllers can be driven from tests with a fake req (params, sender, body) and a res that records `status()`/`json()`.

Check: TT-19 t15 D1 was red on the original controller only because it read the stored key. From [[TT-19-trip-end-publishes-current-vehicle-state]]; rule it guards: [[trip-end-published-state]].

enforced by: shuttle-tracking-backend/tests/test_t15_tracking_lifecycle.js

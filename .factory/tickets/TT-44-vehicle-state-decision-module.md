---
title: TT-44 one module for vehicle-state decisions
answers: Why is the vehicle public-state decision made in one module, and what was not unified?
tags: [refactor, vehicle-state, canonical-state, decideVehicleState, selectFreshSource, freshness, tie-break, gap-pins, ingest, refresh, sweep]
repo: TramTrackingSystem
updated: 2026-12-13
date: 2026-12-13
---
Problem: three entry points made the vehicle public-state decision: ingest (evaluateCanonicalLocation), refresh (refreshCanonicalState) and the 10 s sweep (sweepSourceHealth). Each had its own freshness constant and selection loop, and the source-type union was copied in 9 places.
Decision: one pure decideVehicleState and one async selectFreshSource loop, with one SOURCE_FRESHNESS_WINDOW_MS in canonical-state.service.ts and one TrackingSourceType in src/types/tracking-source.ts. Each entry point keeps its own gathering (same awaits, order, clock samples and stop points), then decides, then publishes through the existing builders. Not taken: an eager shared gather (it changes read extent and order), and one shared sort (ingest DB ORDER BY vs refresh localeCompare pick different winners on an equal-priority tie; unifying them is TT-45).
Changed: feature [[vehicle-state-decision]]; builds on [[TT-06-vehicle-state-characterization-pins]]. PR https://github.com/nsgundam/TramTrackingSystem/pull/18 (merged 3e4c5a4).
Lesson: for a same-outputs refactor, write the gap pins on unmodified base before the reshape (U0), then prove they bite with mutations. They caught the tie-break divergence before any code moved. Harness lesson: [[pin-check-merge-base]].

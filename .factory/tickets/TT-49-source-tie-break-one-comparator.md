---
title: TT-49 ingest and refresh pick the same source when priorities tie
answers: When two sources of one vehicle have equal priority, which one wins, and why is it the same on ingest and refresh?
tags: [vehicle-state, canonical-state, tie-break, priority, collation, localeCompare, ingest, refresh, compareSourcesForSelection]
repo: TramTrackingSystem
updated: 2026-12-14
date: 2026-12-14
---
Problem: ingest took the DB ORDER BY (priority, trackingSourceId), byte order under the CI image's musl en_US.utf8, and stopped at the first fresh source; refresh sorted with localeCompare. On an equal-priority tie both fresh, the two paths selected different sources and the vehicle's published location flipped with every message and refresh. Measured: 86 of 190 id pairs order differently (case, `-` vs `_`), not only case-only ids.
Decision: one comparator, compareSourcesForSelection in canonical-state.service.ts (priority ascending, then id in JavaScript code-unit order), used by both paths; findActiveAssignmentsForVehicle no longer orders, so selection does not depend on the database collation (the owner, option 1). Not taken: localeCompare on both paths (ICU-version dependent), SQL ORDER BY on both (collation dependent, production collation unmeasured), making priority unique per vehicle (out of scope).
Changed: [[vehicle-state-decision]], PR https://github.com/nsgundam/TramTrackingSystem/pull/24 (merged 6e48e29)
Lesson: when two code paths order the same rows, measure both orders on the real DB image before choosing; a fixture created in the order the DB already returns cannot catch a revert to SQL order, so create tie fixtures in reverse of the chosen order.

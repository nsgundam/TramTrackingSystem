---
title: TT-46 disposable-DB guard agrees with runtime parsing (differential test)
answers: Does the lifecycle disposable-DB guard parse DATABASE_URL the same way the suites' runtime does, and what proves it?
tags: [guard, lifecycle, database-url, differential-test, whitespace, trim, tests, safety]
repo: TramTrackingSystem
updated: 2026-12-14
date: 2026-12-14
---
Problem: runtime config trims DATABASE_URL before pg parses it; the guard did not, so a whitespace-padded URL made the guard judge a different database name than the suites connect to (TRA-1 P3 follow-up).
Decision: the guard trims like runtime and keeps importing only pg (suites call it before any dist import; kit C9/C10/C13 run without a build). Rejected: the guard calling parseRuntimeConfig from dist. A differential table in the guard test feeds each env to the guard and to dist parseRuntimeConfig + pg.Client and fails on disagreement.
Changed: [[lifecycle-suites-disposable-database]], [[safety-guard-uses-consumer-parser]], PR https://github.com/nsgundam/TramTrackingSystem/pull/20 (merged 3d09b7c)
Lesson: for URLs runtime rejects as malformed, the guard may still accept, but the suite throws at dist import (src/config/prisma.ts parses config at module load) before any DB client exists, so no data is at risk. The differential oracle's "runtime throws → must refuse" is stricter than the safety property; tightening it is an open follow-up.
Superseded in part 2026-12-14 by [[TT-50-guard-refuses-runtime-rejected-urls]] (the user, D1): the guard now refuses whatever runtime rejects and loads parseRuntimeConfig lazily after its pg checks; the open follow-up is closed.

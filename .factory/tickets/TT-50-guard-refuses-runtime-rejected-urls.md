---
title: TT-50 lifecycle guard refuses DATABASE_URLs runtime rejects
answers: Does the disposable-DB guard refuse URLs that runtime parseRuntimeConfig rejects, and how does it still refuse with no build?
tags: [guard, lifecycle, database-url, differential-test, runtime-config, no-build, tests, safety]
repo: TramTrackingSystem
updated: 2026-12-14
date: 2026-12-14
---
Problem: the guard accepted 3 URL forms runtime rejects (slash path, http scheme, empty authority with ?host=), and the blank/missing tests used consent tt_ci, so a guard that fell back to the dev DB still passed.
Decision (the user, D1): the guard refuses whatever runtime rejects. Mechanism: the pg host/consent checks run first on the raw trimmed URL (C9/C10/C13 refuse with no build), then dist/config/runtime.js loads lazily via createRequire and parseRuntimeConfig(env) runs on the full env; a rejection names the field, a load failure names its cause (dist missing, require(esm) off). Rejected: a static dist import (breaks no-build C9/C10, V2 P1), a reduced env (refuses valid production configs and blames DATABASE_URL), an oracle state "runtime rejects -> guard may accept" (TT-46 retro P1).
Changed: [[lifecycle-suites-disposable-database]], [[safety-guard-uses-consumer-parser]], PR https://github.com/nsgundam/TramTrackingSystem/pull/26 (merged aca8d1f)
Lesson: a guard that must run before a build does its own cheap checks first and calls the consumer's validator last, lazily, failing closed when it cannot load.

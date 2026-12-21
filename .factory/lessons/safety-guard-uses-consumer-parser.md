---
title: A safety guard must resolve its input with the consumer's own parser
answers: How do I write a check that decides whether a connection string / URL is safe to use?
tags: [guard, parsing, connection-string, pg, database-url, tests, safety]
repo: TramTrackingSystem
updated: 2026-12-17
---
When a guard decides whether an input (DATABASE_URL here) is safe, resolve it with the same parser and normalisation the consumer will use, not a generic one. In TRA-1 the first guard used `new URL` + decodeURIComponent; pg honours a `?host=` query param (Cloud SQL socket URLs use it), keeps `%2F` encoded, and runtime.ts trims whitespace. Each difference let the guard approve a different host/db than the one the suite connects to.

Avoid: take host and database from `new pg.Client({ connectionString }).host/.database`.

Whitespace trimming (runtime trims, guard did not): closed by TT-46. The guard trims like runtime, and a differential test now feeds the same env to the guard and to dist parseRuntimeConfig + pg and fails on any disagreement. (supersedes 2026-12-13 open gap, [[TT-46-disposable-db-guard-agrees-with-runtime]])

When the consumer rejects an input (runtime throws "DATABASE_URL (malformed)"), the guard refuses it too (the user, TT-50): it then does not depend on the consumer's own rejection, and the differential keeps one exact-equality rule. A guard that must work without a build runs its own pg checks first and loads the consumer's validator last, lazily, refusing when it cannot load. (supersedes the TT-46 "accepting is safe" note, [[TT-50-guard-refuses-runtime-rejected-urls]])

A guard run as its own CLI must also load the env sources every consumer loads, dotenv included: the TT-51 guard CLI first read only process.env and passed a URL that the suites, which load dotenv/config, then refused (V2 P0, [[TT-51-guard-before-migrate-deploy]]).

From [[TRA-1-lifecycle-disposable-db-guard]] (V2 verdicts V2-9bccbb92 and V2-6dfe00b). Cases `?host=postgres.example.invalid`, `?host=/cloudsql/...`, `127.0.0.999`, `qa%2Ftrips`, `qa%ZZ`.

enforced by: shuttle-tracking-backend/tests/test_lifecycle_disposable_db_guard.js

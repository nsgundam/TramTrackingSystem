---
title: TT-04 CI job with Postgres/PostGIS + Redis for lifecycle tests
answers: How do the DB/Redis integration suites (T5 operations, T15 tracking lifecycle) run in CI, and how do I run them locally?
tags: [ci, github-actions, postgis, redis, integration-tests, lifecycle]
repo: TramTrackingSystem
updated: 2026-12-13
date: 2026-12-13
---
Problem: test_t5_operations.js and test_t15_tracking_lifecycle.js need DATABASE_URL and REDIS_URL, so CI never ran trip lifecycle, inactivity auto-close or assignment logic.
Decision: a second `lifecycle` job in .github/workflows/ci.yml with postgis/postgis:16-3.4-alpine and redis:alpine service containers (ports bound to 127.0.0.1, fixed test-only creds, no secrets), calling scripts/ci-lifecycle.sh (prisma migrate deploy, build, both suites, each bounded by GNU timeout on the runner). Not taken: generated per-run credentials (service containers start before steps), waiting for the node --test switch (TT-03). Red proof was local with the same script and a broken endOperationalTrip, not a pushed scratch branch.
Changed: CI only (no feature rules), PR https://github.com/nsgundam/TramTrackingSystem/pull/13 (merged 98b7520). Runtime about 40 s per run on ubuntu-latest.
Lesson: the suites need no seed and clean up their own suffixed rows, so a fresh migrated PostGIS DB is enough. Local rerun harness: kit e2e/ci-lifecycle/run.sh (C1–C6) under enx-lock db. macOS has no `timeout`, so the script's bounds only apply in CI. Linked from `.factory/PROFILE.md`.

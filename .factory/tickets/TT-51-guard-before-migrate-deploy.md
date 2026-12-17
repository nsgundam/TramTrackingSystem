---
title: TT-51 lifecycle guard runs before prisma migrate deploy
answers: Does scripts/ci-lifecycle.sh refuse a non-disposable DATABASE_URL before prisma migrate deploy, and what stays unguarded?
tags: [guard, lifecycle, migrate, prisma, ci-lifecycle, dotenv, harness, tests, safety]
repo: TramTrackingSystem
updated: 2026-12-17
date: 2026-12-17
---
Problem: scripts/ci-lifecycle.sh ran `prisma migrate deploy` before and outside the disposable-DB guard, which lived only inside the four suites, so a refused DATABASE_URL still had its schema migrated.
Decision (PM call, user B1 and D2=1): order is env check, build, guard CLI, migrate, suites. The build moves first because the guard loads dist/config/runtime.js (TT-50). The guard is a thin CLI (tests/helpers/assert-disposable-database.js) that loads dotenv/config, then calls the one assertDisposableDatabase; it prints only the guard message and exits non-zero. Harness C5 (now sets consent so it still reaches migrate) and C8 (now expects refusal before migrate and no _prisma_migrations table) and their journey rows were updated (D2=1). Not taken: guarding docker-entrypoint.sh and the harness's own migrate calls (user B1, a later ticket); a second shell-only validator (rejected, one authoritative guard).
Changed: [[lifecycle-suites-disposable-database]], [[safety-guard-uses-consumer-parser]], PR: branch fix/tt-51-guard-migrate-deploy (gh pr list --state all --head fix/tt-51-guard-migrate-deploy)
Lesson: a guard CLI must load the same env sources, dotenv included, as every consumer it protects (V2 P0: without dotenv the CLI passed an env the suites then refused).

# TT-51: กัน prisma migrate deploy ไม่ให้รันกับฐานข้อมูลที่ไม่ใช่ฐานทิ้งได้ (ช่องที่เหลือของ guard ใน ci-lifecycle)

Stage: pr ready (awaiting go TT-51 push-and-pr)
Risk lane: MEDIUM, because it changes the order of the CI lifecycle job and what may reach `prisma migrate deploy`; no migration, no product code, production entrypoint untouched (B1)
Tracker: board TT-51   Branch: fix/tt-51-guard-migrate-deploy (worktree ~/TramTrackingSystem-wt/tt-51, base origin/main 8f41b5c)   PR: -

## Ticket

| Claim | What the ticket says | Verdict | Evidence |
|---|---|---|---|
| Symptom | `prisma migrate deploy` in the lifecycle job runs without the disposable-DB guard | confirmed | `scripts/ci-lifecycle.sh:25` migrates; the guard runs only inside the suites at :31–:40 (`tests/helpers/disposable-database.js:24`, called at line 5 of each suite); scout/01 Q1, Q3 |
| Diagnosis | the guard left this step open (TRA-1, TT-50 Remaining risk) | confirmed | `.factory/tickets/TRA-1-lifecycle-disposable-db-guard.md:12`; TT-50 ticket Outcome |
| Prescribed fix | guard migrate deploy | hypothesis; scope set by B1 (CI script only) | decisions.tsv B1 |
| Acceptance criteria | not written in the ticket | written below (Done means) | - |

## Prior work

| Ticket | Status | What was found and changed | Why it is back or different |
|---|---|---|---|
| TT-04 (PR #13) | merged | added the lifecycle job and `scripts/ci-lifecycle.sh` (migrate, build, suites) | migrate step was never guarded |
| TRA-1 (PR #16) | merged | guard in the 4 suites; recorded migrate deploy as still unguarded | this ticket |
| TT-46 (PR #20) | merged | guard trims DATABASE_URL like runtime; differential test | guard semantics this ticket reuses |
| TT-48 (PR #22) | merged | guard test reads the suite list from ci-lifecycle.sh | a new guard line must not be read as a suite |
| TT-50 (PR #26, retro #28) | merged | guard refuses what `parseRuntimeConfig` rejects; loads `dist/config/runtime.js` lazily, refuses without a build | the guard now needs `dist/`, which ci-lifecycle.sh builds only after migrate |

enx-kb: nothing found for "migrate deploy guard" or "prisma migrate disposable" (scout/01 Q5).

## Definition of Ready

- [x] Goal clear  - [x] Acceptance criteria testable (D2=1)  - [x] Dependencies done  - [x] Access and tools available

## Root cause or current flow

Current order in `scripts/ci-lifecycle.sh`: require DATABASE_URL/REDIS_URL (:7–8) → `npx prisma migrate deploy` (:25) → `npm run build` (:28; `prebuild` = `prisma generate`, `build` = `tsc`, no DB) → 4 suites, each calling `assertDisposableDatabase()` first. So a DATABASE_URL that is not loopback, or has no matching `LIFECYCLE_DISPOSABLE_DATABASE`, gets its schema migrated before any suite refuses it.

Migrate's own consumer of the URL is `shuttle-tracking-backend/prisma.config.ts`: `process.env.DATABASE_URL || <dummy localhost>` (raw, untrimmed; `dotenv/config` does not override an env var already set, and the script refuses an unset/empty one at :7).

Constraints on the fix:
- The guard is import-only (no CLI entry), and since TT-50 it loads `dist/config/runtime.js`; without a build it refuses. So the guard can run before migrate only if the build moves first.
- The guard test's suite regex (`\bnode\s+(tests\/[\w.-]+\.js)`) ignores `tests/helpers/…`, but the harness sed (`run.sh:525`, `bounded N node tests/<anything>.js`) would read a `bounded N node tests/helpers/x.js` line as a suite. The guard line must not take that shape.
- Existing harness cases that change by design: C8 asserts "migrations ran" and "T5 suite started" with consent unset; C5 (closed port, no consent) asserts a P1001/connection error from migrate. With the guard first, both are refused before migrate. B1 says the harness stays untouched → D2.

Repro (PM, base 8f41b5c; `evidence/U1/pm-repro-base.txt`): `npx`, `npm`, `node` stubbed on PATH, `DATABASE_URL=postgres://u:p@db.example.invalid:5432/prod`, consent unset → `bash scripts/ci-lifecycle.sh` calls `npx prisma migrate deploy` first, before any guard runs.

PM call (reversible, recorded): order becomes require env → build → guard → migrate → suites; the guard runs through a thin CLI entry that calls the one `assertDisposableDatabase` (one authoritative implementation, lesson safety-guard-uses-consumer-parser).

## Goal

The lifecycle job refuses a DATABASE_URL the disposable-DB guard refuses before `prisma migrate deploy` runs, so such a database's schema is never touched.

## Done means

- [ ] `scripts/ci-lifecycle.sh` runs the guard after the build and before `prisma migrate deploy`; a refused env exits non-zero with `LIFECYCLE_DB_GUARD_REFUSED` and `prisma migrate deploy` is never invoked → guard test: run the script with `npx`/`npm` stubbed on PATH (stub records calls) for a non-loopback URL and for consent unset → exit != 0, marker, stub log has no `prisma migrate deploy` → evidence: base red (migrate called), head green
- [ ] The accepted env (loopback + matching consent) still reaches migrate and all 4 suites → same stubbed run records `prisma migrate deploy` once, after the guard → evidence: head output
- [ ] The guard test fails if the guard line is removed or moved after the migrate line → mutants M1 (line deleted), M2 (line moved below migrate) → evidence: mutant output
- [ ] The guard CLI adds no second validation path: it calls `assertDisposableDatabase` and prints only the guard's message (no URL, no credentials) → test asserts no credential substring in output
- [ ] The suite list derived by the guard test and by harness `run.sh:525` stays exactly t5, t15, t16, t44 → evidence: test log line and the sed output
- [ ] `enx-ci` green on the committed head

## Test cases (V3)

Harness `.factory/e2e/ci-lifecycle/run.sh` (Docker, `enx-lock db`). D2=1: C5 and C8 expected results updated, nothing else in the harness changes.

| Case | Path | Steps (user view) | Expected | Scenario file |
|---|---|---|---|---|
| C1 | happy | fresh loopback DB, consent set, run ci-lifecycle.sh | exit 0, all migrations applied, suite pass lines | existing C1 |
| C2 | regression | rerun on same DB | exit 0, no pending migrations, no rows left | existing C2 |
| C4 | unhappy | DATABASE_URL unset | refused at :7, migrations not attempted | existing C4 |
| C8 | unhappy (guard) | consent unset, fresh loopback DB | D2=1: exit != 0, marker, no "== Apply migrations ==", `_prisma_migrations` table absent. D2=2: case goes red by design | C8 (updated or known-red) |
| C5 | regression (bound) | closed port | D2=1: consent added, still P1001 from migrate within 60 s. D2=2: refused by guard, P1001 assertion red by design | C5 (updated or known-red) |
| C9/C10/C13 | regression | suites run directly with refused inputs | unchanged | existing |
| C12 | regression | trailing-space URL, consent without space | unchanged (harness runs migrate itself) | existing |

## Keep

- Every guard verdict stays as on main (no change to `assertDisposableDatabase` logic) → guard test differential table unchanged and green.
- CI lifecycle job green on loopback + consent `tt_ci` (`.github/workflows/ci.yml:66–68`) → C1/C2.
- Suites still call the guard themselves (direct runs, C9/C10/C13).

## Out of scope

- `shuttle-tracking-backend/docker-entrypoint.sh` migrate (production path) and the harness's own `prisma migrate deploy` calls (B1; follow-up the user opens later).
- Whether Prisma trims a padded DATABASE_URL like the guard does (host stays loopback either way; note for the follow-up).
- Any change to the guard's rules.

## Proposal

n/a: bounded safety fix in one job.

## Plan

| Unit | Kind | Playbook | Ends when |
|---|---|---|---|
| U1 | bug fix (safety gap) | bug-fix.md | Done means checked, V1 green, V2 PASS, V3 per D2 |

## Rollout and rollback

n/a: MEDIUM; revert of one commit restores the old order.

## Outcome

- What changed: `scripts/ci-lifecycle.sh` runs build -> guard -> migrate -> 4 suites; new `tests/helpers/assert-disposable-database.js` (loads `dotenv/config`, then the one `assertDisposableDatabase`); guard test runs the real script with stubbed npm/npx (refused envs incl. a production dotenv fixture never reach migrate; strict build < guard < migrate < every suite); harness C5 (consent set, migrate banner required) and C8 (refused before migrate, no `_prisma_migrations`) updated per D2=1; `docs/testing/ci-checks.md` lifecycle section updated.
- Evidence: `evidence/U1/` (pm-repro-base, base-red, head-green, M1-M4, round1-red/green, suites, enx-ci, pm-repro-v2-p0), `evidence/V3/` (9 cases).
- V1 PASS; V2 FAIL (85d950a, codex gpt-6.2-sol, P0 dotenv split + 3 P2) -> PASS (52be9bd, 2 P2 follow-ups); V3 PASS 9/9 cases, 129/129 steps at 52be9bd (C5 elapsed 5 s of 60).
- Fix rounds: 1. First-pass V2: no. V2 findings that led to code: 4 of 6.
- Dates: start 2026-12-14, PR -.
- Follow-ups: guard migrate in `docker-entrypoint.sh` and the harness's own migrate calls (user, B1); Prisma vs guard trim parity for a padded DATABASE_URL; C8 inherits DOTENV_CONFIG_PATH (consent could be reloaded from a dotenv file); DOTENV_CONFIG_DEBUG adds dotenv output before a refusal.


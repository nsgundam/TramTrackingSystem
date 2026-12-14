# TT-50: ให้เทสต์เทียบ guard กับตัวอ่านจริงแยกกรณีที่ระบบจริงปฏิเสธ URL และเทสต์ URL ว่าง

Stage: pr ready
Risk lane: LOW, because only test code changes (the test-only guard helper and its test); no product code, no migration
Tracker: board TT-50   Branch: test/tt-50-oracle-runtime-rejects (worktree ~/TramTrackingSystem-wt/tt-50, base origin/main 7e17c44)   PR: -

## Ticket

| Claim | What the ticket says | Verdict | Evidence |
|---|---|---|---|
| Symptom | The differential table in `shuttle-tracking-backend/tests/test_lifecycle_disposable_db_guard.js` has no rows for URLs runtime rejects; the blank/missing URL tests use consent `tt_ci`, so a guard that used the runtime fallback would still pass | confirmed | TT-46 V2 P0 (re-rated P2) and P2; PM probe below |
| Diagnosis | Retro TT-46 proposal 1: the oracle should treat "runtime rejects" as its own outcome | hypothesis; see Root cause | retro 2026-12-14-TT-46.md |
| Prescribed fix | Kickoff: those rows "assert only that the guard refuses". Retro diff: those rows assert nothing about the guard ("either guard verdict is safe") | the two differ; owner decides | see Root cause |
| Acceptance criteria | (a) runtime-rejected rows separated and malformed-URL rows added; (b) blank/missing tests use consent = dev fallback DB name | testable | - |

## Prior work

| Ticket | Status | What was found and changed | Why it is back or different |
|---|---|---|---|
| TRA-1 | merged | added the disposable-DB guard to the lifecycle suites; recorded `prisma migrate deploy` as unguarded | the migrate step still runs before the guard (`scripts/ci-lifecycle.sh`) |
| TT-46 (PR #20) | merged 3d09b7c | guard trims like runtime; differential table vs `parseRuntimeConfig` + pg | left 2 P2 follow-ups, this ticket |
| TT-48 (PR #22) | merged | suite list derived from ci-lifecycle.sh | same test file; no conflict |

## Definition of Ready

- [x] Goal clear  - [x] Acceptance criteria testable  - [x] Dependencies done  - [x] Access and tools available
D1 answered: option 1.

## Root cause or current flow

PM probe (tt-48 worktree, same guard and runtime as origin/main):

| Input | guard | runtime `parseRuntimeConfig` |
|---|---|---|
| `postgres://u:p@localhost:5432/qa/trips`, consent `qa/trips` | accept | throws (malformed) |
| `http://u:p@localhost:5432/tt_ci`, consent `tt_ci` | accept | throws |
| `postgres:///tt_ci?host=localhost`, consent `tt_ci` | accept | throws |
| blank `   `, consent `shuttle_tracking` | refuse | resolves dev fallback `localhost/shuttle_tracking` |
| missing, consent `shuttle_tracking` | refuse | resolves dev fallback |

The current oracle returns `false` when runtime throws, so adding these rows to the existing equality table fails today (that was V2's finding). Consumers of `DATABASE_URL` in the lifecycle path: runtime (`dist` import, behind the guard) and `npx prisma migrate deploy` in `scripts/ci-lifecycle.sh`, which runs first and is not behind the guard at all. So for these rows "nothing is reached" holds only for the guarded suite path; migrate's behavior does not depend on the guard verdict either way.

## Goal

The guard test states the real safety rule for URLs runtime rejects and catches a guard that falls back to the dev database on a blank or missing URL.

## Done means

D1 = option 1 (user, 2026-12-14; recorded by the secretary in ~/work-briefs/TramTrackingSystem/TT-50/decisions.tsv): the guard refuses every URL runtime rejects.

- [ ] Guard resolves `DATABASE_URL` through runtime's own parser (`parseRuntimeConfig` from `dist/config/runtime.js`, then pg on the returned `databaseUrl`); blank/missing is refused before that call, as now → red on base, green on head
- [ ] Three rows (slash path `qa/trips`, `http://` scheme, `postgres:///tt_ci?host=localhost`) join the existing differential table under the unchanged exact-equality oracle → `node tests/test_lifecycle_disposable_db_guard.js` fails on base (guard accepts), passes on head → evidence: base and head output
- [ ] Same three rows join `refusedCases`, so every lifecycle suite exits with the guard marker, no raw parse error, no credential leak → same run
- [ ] Blank and missing `DATABASE_URL` tests use consent `shuttle_tracking` (the `DEVELOPMENT_DATABASE_URL` name) → mutant: a guard that falls back to the dev URL fails them → evidence: mutant output
- [ ] Mutant: guard without the runtime-parser call fails the three new rows → evidence: mutant output
- [ ] A short test comment says `prisma migrate deploy` in `scripts/ci-lifecycle.sh` runs before and outside this guard (no claim that nothing reaches a database)
- [ ] `enx-ci` green on the committed head

## Test cases (V3)

n/a: test-only change; the guard test spawns all 4 lifecycle suites itself (no DB needed), which covers what V3 would.

## Keep

- Every existing refused case and differential row keeps its verdict.
- Lifecycle suites still accept loopback + matching consent (CI lifecycle job green).

## Out of scope

- Guarding `prisma migrate deploy` (TRA-1 gap; its own ticket if wanted).
- EnaceX playbook changes (retro P2/P3; keeper's).
- TT-49 files (vehicle-state tie-break).

## Proposal

n/a: small test change.

## Plan

| Unit | Kind | Playbook | Ends when |
|---|---|---|---|
| U1 | bug fix (test gap) | bug-fix.md | Done means checked, V1 green |

## Rollout and rollback

n/a: LOW.

## Outcome

- What changed: `tests/helpers/disposable-database.js` keeps its pg host/consent checks on the raw URL, then lazily loads `dist/config/runtime.js` (createRequire) and refuses whatever `parseRuntimeConfig(env)` rejects, naming the field; a load failure refuses with its cause. The guard test adds 3 runtime-rejected rows to the exact-equality table and the spawned-suite refusals, a no-build check on a per-run copy, field-naming refusals, raw-error assertions, and blank/missing consent `shuttle_tracking`.
- Evidence: ~/work-briefs/TramTrackingSystem/TT-50/evidence/U1/ (base-red, round2 head-green, concurrent, mutants M1/M2, no-dist, enx-ci).
- V1 PASS; V2 FAIL (b90b30b, codex gpt-6.2-sol, P1 no-build) → FAIL (9423d31, P1 re-rated P2 + 2 P2) → PASS (91e4da0, claude:opus, 1 P3); V3 n/a (LOW, the guard test spawns the 4 suites). enx-ci --check 91e4da0 PASS 23/0/0.
- Fix rounds: 2 (round 2 by user choice for P2s). First-pass V2: no. V2 findings that led to code: 5 of 6 (P3 left as follow-up).
- Dates: start 2026-12-14, PR 2026-12-14.
- Remaining risk: `prisma migrate deploy` in scripts/ci-lifecycle.sh stays outside the guard (TRA-1 gap, out of scope); a killed test run leaves an untracked `tests/helpers/unbuilt-copy-*` dir (P3).

validation:
  ticket: TT-51
  round: V3
  commit: 52be9bdc
  status: PASS
  tests_executed: 129
  tests_passed: 129
  tests_failed: 0
  tests_skipped: 0
  evidence: /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/summary.txt, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C1-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C1-assertions.txt, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C2-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C2-assertions.txt, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C4-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C4-assertions.txt, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C5-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C5-assertions.txt, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C8-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C8-assertions.txt, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C9-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C9-assertions.txt, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C10-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C10-assertions.txt, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C12-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C12-assertions.txt, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C13-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C13-assertions.txt
model: claude:claude-haiku-5-5 (enx-qa; ran the ci-lifecycle harness run.sh, no model judgement involved)

| scenario | status | failing step | message | evidence |
|---|---|---|---|---|
| C1 fresh DB green | PASS | - | exit 0; 12 migrations found and applied; T5, T15, T16 (both rows), T44 pass lines, no not-ok | /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C1-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C1-assertions.txt |
| C2 rerun same DB | PASS | - | exit 0; no pending migrations; T5/T15 pass; all six tables empty after suites | /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C2-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C2-assertions.txt |
| C4 DATABASE_URL unset | PASS | - | exit 1; DATABASE_URL required message; no migrate, no pass line | /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C4-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C4-assertions.txt |
| C5 DB unreachable (bound) | PASS | - | exit 1 after 5 s (bound 60 s, not killed); reached "== Apply migrations =="; connection error; no pass line | /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C5-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C5-assertions.txt |
| C8 consent unset (guard) | PASS | - | exit 1; LIFECYCLE_DB_GUARD_REFUSED before migrate; no suite started (T5/T15/T16/T44); psql: _prisma_migrations absent | /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C8-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C8-assertions.txt |
| C9 remote host refused | PASS | - | exit 0 per harness case (all suites refused, marker, no redis failure, no pass line); 25 assertions ok | /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C9-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C9-assertions.txt |
| C10 consent names other DB | PASS | - | all suites refused with consent-variable reason; no pass line; 25 assertions ok | /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C10-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C10-assertions.txt |
| C12 trailing space in URL | PASS | - | exit 0; guard accepts trimmed URL; T5 pass line; 4 assertions ok | /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C12-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C12-assertions.txt |
| C13 trailing space, consent with space | PASS | - | all suites refused on consent-variable reason, no connection error, no credentials in output; 33 assertions ok | /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C13-result.json, /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/C13-assertions.txt |

Counts: steps = assertion lines (ok) summed over scenarios: C1 10, C2 13, C4 5, C5 5, C8 9, C9 25, C10 25, C12 4, C13 33 = 129. No "not ok" line in any case, so no rerun was needed.

Commands run:
- Attempt 1 (blocked, exit 76, Docker not answering; no scenario ran): ~/enacex/bin/enx-lock db -- /Users/ns/TramTrackingSystem-wt/tt-51/.factory/e2e/ci-lifecycle/run.sh --out <scratch>/tt51-v3 /Users/ns/TramTrackingSystem-wt/tt-51 C1 C2 C4 C5 C8 C9 C10 C12 C13
- Attempt 2 (after coordinator reported Docker answering, docker info 29.7.2), same command, same out dir (wiped first), output /private/tmp/claude-503/-Users-ns-TramTrackingSystem/a7bd1692-0413-42f9-b992-3e996f3a4af0/scratchpad/tt51-v3-run2.log, EXIT=0, passed=9 failed=0.
- Scratch out dir: /private/tmp/claude-503/-Users-ns-TramTrackingSystem/a7bd1692-0413-42f9-b992-3e996f3a4af0/scratchpad/tt51-v3. Checkout head verified 52be9bdc, not modified by the harness except gitignored dist/ and prisma client as the harness documents.

Machine notes: C1 ran the image on linux/amd64 under arm64 host (Docker platform warning only, no failure).

Read ~/enacex/core/worker.md before anything else.
Role: enx-qa
Ticket: /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/ticket.md (section "Test cases (V3)")
Kit: verify skill /Users/ns/TramTrackingSystem-wt/tt-51/.factory/verify/SKILL.md; journey notes folder /Users/ns/TramTrackingSystem-wt/tt-51/.factory/verify/journeys (read ci-lifecycle.md "Run" and "What proves what").
Checkout: /Users/ns/TramTrackingSystem-wt/tt-51 at head 52be9bd (do not edit, commit or switch branches; uncommitted PM files under .factory/plans/TT-51/ are expected).
Task: V3 run of the ci-lifecycle harness on this head.
1. Changed flow + regression, one run: `~/enacex/bin/enx-lock db -- /Users/ns/TramTrackingSystem-wt/tt-51/.factory/e2e/ci-lifecycle/run.sh --out <scratch>/tt51-v3 /Users/ns/TramTrackingSystem-wt/tt-51 C1 C2 C4 C5 C8 C9 C10 C12 C13`
   Expected: every case PASS. C8 = refused before migrate (marker, no "== Apply migrations ==", no suite banner incl. T44, no _prisma_migrations table). C5 = consent set, "== Apply migrations ==" then P1001/connection error, not killed at 60 s; record elapsed_seconds. C1/C2 = build, guard, migrate, all suites green.
2. A failed case reruns once alone to tell a flaky run apart.
Write the verdict to /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/verdicts/V3-52be9bdc.md (format ~/enacex/contracts/verifier.md "Verdict file", model: line = what ran) and the evidence pack to verdicts/v3-evidence.md (per failure: command, exit code, failed assertion, error, suspected cause code/test/environment citing lines). Copy summary.txt and each case's assertions.txt and result.json into /Users/ns/TramTrackingSystem-wt/tt-51/.factory/plans/TT-51/evidence/V3/. No credentials in anything you write (harness creds are fixtures; still do not copy connection strings). enx-lock exit 75/76/77 = machine problem: stop and report it.
Reply in at most 10 lines: status, head SHA, file paths. Details go in files.

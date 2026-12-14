# TramTrackingSystem profile

The first file any PM or agent reads before working in `TramTrackingSystem`. Facts only, each one something a reader acts on; link to notes (`[[name]]`: features, rules, lessons) instead of repeating them, and never restate what the code says. Kept by the librarian. This whole folder (`TramTrackingSystem/` in the knowledge store, or the repo's `.factory/`) is the repo's kit, written to move into the repo later.

## What it is

<1–3 lines: product, who uses it, stack, monorepo layout (apps and what each serves).>

## Run and check locally

- V1 steps: `ci.txt` in this folder (run by `enx-ci`), unless the repo has `.ci-local`. Lifecycle suites: [[lifecycle-suites-disposable-database]], [[TT-04-ci-lifecycle-job]], [[TT-06-vehicle-state-characterization-pins]], [[TRA-1-lifecycle-disposable-db-guard]], [[TT-45-ci-lifecycle-t44-gap-pins]]
- <install, build, and dev commands an agent needs; what needs secrets or Docker and what does not.>

## Verify

How to drive the app and prove a change (surfaces, harnesses, test data, evidence) lives in `verify/SKILL.md` in this kit. Read it at V3, not before.

## Risk hot spots

<paths or modules whose change makes a ticket HIGH, and why (money, auth, personal data, migrations, external API).>

## Conventions

<branch and PR title format, merge rule, UI language; or a pointer to the decisions entry.>

---
title: "Pin file unchanged" checks compare against the merge-base with main, never a fixed old SHA
answers: What should a check that a pinned test file is unchanged compare against?
tags: [tests, pins, merge-base, ci-lifecycle, harness, sha, gap-pins, lifecycle]
repo: TramTrackingSystem
updated: 2026-12-13
---
What went wrong: kit ci-lifecycle C11 (gap pins on base and head) first checked t16 against the fixed base ddc7472. That fails once main changes t16 (TRA-1 added a 3-line LIFECYCLE_DISPOSABLE_DATABASE guard).

How to avoid it: for any "pin file unchanged" check, compare against the merge-base of the head and origin/main, never a fixed old SHA.

Check: kit `e2e/ci-lifecycle/run.sh` case C11 now compares t16 at the checkout with its merge-base with origin/main. From [[TT-44-vehicle-state-decision-module]]; related [[TRA-1-lifecycle-disposable-db-guard]].

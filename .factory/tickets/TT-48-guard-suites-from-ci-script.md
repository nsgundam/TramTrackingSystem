---
title: TT-48 Guard test reads lifecycle suites from the CI script
answers: Where does the disposable-DB guard test get its list of lifecycle suites, and what happens when CI runs a suite that is not guarded?
tags: [ci, lifecycle, guard, disposable, tests, suites, drift]
repo: TramTrackingSystem
updated: 2026-12-14
date: 2026-12-14
---
Problem: the guard test kept a hand-written SUITES list, so a suite added to CI without the guard stayed green (t44 in TT-45).
Decision: derive SUITES from scripts/ci-lifecycle.sh with a regex, and fail closed on an empty list or a missing file. A shared suites file was not taken: it would mean changing the CI script.
Changed: [[lifecycle-suites-disposable-database]], PR https://github.com/nsgundam/TramTrackingSystem/pull/22
Lesson: a list that duplicates what CI runs should be read from the CI script, and a mutation that adds an unguarded line proves the guard.

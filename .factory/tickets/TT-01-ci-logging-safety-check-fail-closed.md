---
title: TT-01 CI unsafe-logging check fails closed
answers: Why did the unsafe-logging check silently pass in CI, and how is it made to fail closed?
tags: [ci, logging, unsafe-logging, ripgrep, rg, grep, set-e, exit-status, fail-closed]
repo: TramTrackingSystem
updated: 2026-12-13
date: 2026-12-13
---
Problem: scripts/ci-checks.sh ran `if rg …; then exit 1; fi`. rg is not on ubuntu-latest, so exit 127 took the pass branch and the unsafe-logging check never ran in CI (run 42458562986 log: `rg: command not found` then `All CI checks passed.`).
Decision: grep -rEn in scripts/check-unsafe-logging.sh with explicit status handling (0 match → fail, 1 → pass, other → fail; non-dir target → fail), plus scripts/test-unsafe-logging-check.sh (8 assertions incl. a stub grep exiting 2), both run from ci-checks.sh. Not taken: installing ripgrep in CI (new dependency, ci.yml change).
Changed: CI only (no feature rules), run in CI by scripts/ci-checks.sh. PR https://github.com/nsgundam/TramTrackingSystem/pull/12 (merged dd50872).
Lesson: a check inside an `if` condition is exempt from set -e; any non-zero status, including "command not found", reads as "no match". Branch on the exact status. See [[bsd-grep-missing-path-exit-status]].
enforced by: scripts/test-unsafe-logging-check.sh

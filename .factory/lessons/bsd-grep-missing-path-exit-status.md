---
title: BSD grep exits 1 for a missing path with --include
answers: Why does a fail-closed grep check pass on macOS when its target directory is missing or typo'd?
tags: [grep, bsd-grep, macos, exit-status, fail-closed, ci, shell]
repo: TramTrackingSystem
updated: 2026-12-13
---
On macOS (BSD `/usr/bin/grep`), `grep -r --include='*.ts' pattern /missing/dir` exits 1 (no match), not 2 (error); without `--include` it exits 2. GNU grep returns 2. A fail-closed check that trusts grep's status alone passes on a typo'd or missing target.

Avoid: guard with `[ -d "$target" ]` before grep, and treat any status other than 0/1 as failure.

Enforced by the "missing target dir fails" case. From [[TT-01-ci-logging-safety-check-fail-closed]].

enforced by: scripts/test-unsafe-logging-check.sh

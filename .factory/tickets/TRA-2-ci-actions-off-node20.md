---
title: TRA-2 move CI actions off deprecated Node 20
answers: Which versions of actions/checkout and actions/setup-node does CI use, and why
tags: [ci, github-actions, node20, node24, checkout, setup-node, deprecation]
repo: TramTrackingSystem
updated: 2026-12-13
date: 2026-12-13
---
Problem: every CI run warned "Node.js 20 is deprecated" for actions/checkout@v4 and actions/setup-node@v4 in both the checks and lifecycle jobs.
Decision: bump both to @v7 (major tag, matching the repo's pinning style). Picked from each action's action.yml `runs.using` read through the GitHub API (v4 node20; v5, v6, v7 node24), not from memory; v5/v6 also run node24, but v7 is the current major. Not taken: SHA pinning (out of scope).
Changed: CI only (no feature rules), .github/workflows/ci.yml (jobs from [[TT-04-ci-lifecycle-job]]). PR https://github.com/nsgundam/TramTrackingSystem/pull/17 (merged 96f48ee).
Lesson: prove a CI-annotation fix with the check-runs annotations API on the PR's runs, see the knowledge-store rule `github-action-version-bump`. setup-node v5+ auto-caches only when package.json has a `packageManager` field, and this repo has none.

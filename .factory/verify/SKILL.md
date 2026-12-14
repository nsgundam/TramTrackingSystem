---
name: verify-TramTrackingSystem
description: How to prove a change to TramTrackingSystem works the way a user meets it - start what it needs, drive each surface with its scripted harness, collect evidence. Use when running V3, writing or running e2e scenarios, or checking a UI change in TramTrackingSystem before handing it on. Not needed for designing or writing code.
---

# Verify TramTrackingSystem

Read this when you check behavior, not before. It is the kit's single answer to "how do I drive this app and prove it works". Scenarios hold the expectations; this file says how to run them. Facts you ran only; `unknown` where you did not.

## Before you start

<what must be up and how: Docker, a local server and its port, staging, a phone with mirroring, a logged-in test account. Which commands need `~/enacex/bin/enx-lock browser`.>

## Surfaces

| Surface | Harness (kit `e2e/`) | One scenario | Regression set | Also check |
|---|---|---|---|---|
| <web, LINE, mobile, API, job> | <folder, or "none: T3 browser/device"> | <command> | <command> | <logs, console, rows to read back> |

## Test data

<where fixtures live, how a test logs in, what is fake. Never real customer data, secrets, or tokens in a scenario or evidence.>

## Evidence

<what a verdict must attach per surface: result.json, video, screenshots, the log lines or rows read back.>

## Gotchas

<what makes a run `NOT_VERIFIED` instead of `FAIL` (no device, server down, login wall), flaky waits and their fix, known console noise and why it is allowed.>

## Journeys

<optional: one file per user journey in `journeys/<name>.md` here (the folder `~/enacex/bin/enx-kit journeys-dir TramTrackingSystem` prints) - how a user reaches it, how to drive it with the harness, what end state proves it. List them: `- journeys/<name>.md: <one line>`. (Business rules live in the kit root's `features/` notes, kept by the librarian; this folder is only about driving the app.)>

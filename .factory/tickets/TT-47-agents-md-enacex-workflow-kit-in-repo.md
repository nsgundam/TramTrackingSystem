---
title: TT-47 AGENTS.md follows the EnaceX workflow; repo kit moved into .factory
answers: Why does AGENTS.md use V1-V3 instead of the Sol-high reviewer and mandatory AGY routing, and where does the repo kit live?
tags: [agents-md, workflow, review, kit, factory, frontend-routing]
repo: TramTrackingSystem
updated: 2026-12-14
date: 2026-12-14
---
Problem: AGENTS.md (201 lines) required a Sol-high review on every change and AGY for all frontend work, which duplicated the EnaceX V1-V3 flow; the kit lived outside the repo.
Decision (owner): V1-V3 replace Sol-high; AGY is no longer mandatory (DESIGN.md + frontend-design reading kept); AGENTS.md rewritten in enx-kit init shape (88 lines); kit moved byte-identical into .factory/; old workflow doc archived under docs/archive/old-ai-workflow/; .codex/agents/sol-high-reviewer.toml deleted. Rejected: running init (never overwrites AGENTS.md, would scaffold a second kit); a symlink to the store (follows whichever branch is checked out).
Changed: PR https://github.com/nsgundam/TramTrackingSystem/pull/21 (merged 8c80057)
Lesson: a rewrite that maps rules by section ("Kept") lost five rule clauses that V2 caught (stateful-op cleanup, acceptable risk, UI states, cheapest deterministic test, one authoritative implementation); check kept rules by anchor phrases.

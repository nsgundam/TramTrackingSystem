# TramTrackingSystem

Real-time tram/shuttle tracking for a university: riders see live vehicle positions on a map, admins
manage routes, stops, devices and trip history. Vehicles send GPS from ESP32 firmware over Socket.IO.

- `shuttle-tracking-backend/`: Node.js, Express, Socket.IO, Prisma on PostgreSQL + PostGIS, Redis.
- `shuttle-tracking-web/`: Next.js + TypeScript rider map and admin UI.
- `docker/`, `docker-compose*.yml`: local and production stacks.
- `docs/`: durable knowledge only (start at `docs/README.md`). `DESIGN.md`, `PRODUCT.md`: design
  system and product direction.

## Commands

- install: `npm ci --prefix shuttle-tracking-backend && npm ci --prefix shuttle-tracking-web`
  (a fresh worktree needs both before any check)
- backend check (build, boundary tests, prisma validate): `npm --prefix shuttle-tracking-backend run check`
- frontend: `npm --prefix shuttle-tracking-web run lint`, `cd shuttle-tracking-web && npx tsc --noEmit`,
  unit tests `npm run test:t8`, `test:t9`, `test:simulator-tooling`, `test:history-filters`
- logging guard: `bash scripts/test-unsafe-logging-check.sh`
- full stack: `docker compose --env-file .env up --build -d` (see README).
- DB/Redis lifecycle suites (T5, T15, T16, T44) run in the CI `lifecycle` job; locally only on a
  disposable Docker database (`.factory/e2e/ci-lifecycle/run.sh` under
  `~/enacex/bin/enx-lock db --` does this).

## Who decides

- The owner decides the problem, requirement, acceptance criteria, design trade-offs, acceptable
  risk, scope, merge and release.
- Finding a problem does not authorize fixing it. Report it with evidence; it becomes work only when
  the owner says so. A request to investigate, plan or review stays read-only.
- Push, opening a PR, deploy, running a migration, or touching any non-disposable target needs the
  owner's explicit go.

## How work is checked

Work runs through the EnaceX ticket flow: PM → dev → V1/V2/V3 → owner. The review gate is that
flow's, not a separate one:

- V1, every change: a test that fails before the change and passes after (or a stated reason none
  can), plus the local CI steps. The test is the cheapest deterministic one that can fail for the
  changed defect or invariant; a diff, build or agent report alone is not evidence.
- V2, MEDIUM and HIGH risk: an independent read-only review on another model than the dev's.
- V3, MEDIUM and HIGH risk: scripted end-to-end scenarios; pass or fail comes from the script.
- Without an orchestrator, ask the owner which of these a change needs before calling it done.

Risk is HIGH for auth, sessions, tokens, permissions, personal data, schema migrations,
infrastructure, or anything hard to reverse. Vehicle state, ingest and what riders see as live
truth are at least MEDIUM.

## Rules

- Never push to `main`. Never commit secrets or `.env*` files; test data is fake.
- Never run `prisma migrate dev`, `prisma db push`, or a migration/seed against anything but a
  disposable local database. Lifecycle suites refuse any DB unless the host is loopback and
  `LIFECYCLE_DISPOSABLE_DATABASE` names it; never bypass that guard.
- Migrations, seeds, runtime smoke checks, hardware/provider testing and deployments are stateful
  operations. Run them only against an explicitly authorized disposable target with a defined
  expected mutation and a cleanup or rollback plan.
- TypeScript stays strict: no explicit or implicit `any`, unsafe double assertions, `@ts-ignore`, or
  lint disables to hide a defect.
- Validate input and authorization at server boundaries. Keep credentials and sensitive payloads out
  of logs; return stable, safe errors.
- Never present simulator or proxy measurements as field or ground-truth evidence. Hardware,
  provider and production behaviour need their own authorized evidence.
- Preserve observable behaviour unless the approved requirement changes it. Prefer small cohesive
  units, explicit dependencies, and one authoritative implementation for each invariant. No unrequested
  redesign, dependency upgrade, API/schema change, or unrelated cleanup.
- Frontend work: read `tools/agy-skills/frontend-design/SKILL.md`, then `DESIGN.md`, before changing
  UI. `DESIGN.md` and the approved scope win over generic design advice. A new surface, a
  behavior-preserving UI refactor, a frontend audit or redesign, or an explicit UI-quality request
  gets an `impeccable` pass first; a material design change is the owner's decision.
- Apply accessibility, responsive behaviour, semantic state, and error/loading/empty states to the
  approved scope; a bounded fix does not become a redesign without approval.

## Knowledge (read only what the task needs)

- `.factory/PROFILE.md`: V1 steps and the notes behind the lifecycle suites.
- `.factory/verify/SKILL.md`: how to drive the app and prove a change.
- Business rules, past decisions, lessons: `enx-kb --root .factory find <words>`,
  then `enx-kb --root .factory show <name>`.
- The code is the truth about what the system does; the notes hold why and who decided.

## Docs

- Keep a document only for durable knowledge: domain behaviour, architecture and invariants, design
  system, deployment, runbooks. Update it when a change makes it wrong.
- Temporary work lives in the ticket, PR, commits and test output, not in new docs.
- `docs/archive/old-ai-workflow/` is history, not instructions or a backlog. Jira is not used here.

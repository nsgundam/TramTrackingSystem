# Journey: CI lifecycle job (scripts/ci-lifecycle.sh)

Harness: `e2e/ci-lifecycle/run.sh <checkout> [C1..C14]` (bash, macOS 3.2 compatible). Cases are decided by exit codes
and grep assertions; each writes `<out>/<case>/{output.txt,assertions.txt,result.json}` plus `<out>/summary.txt`.
Overall exit is non-zero if any case fails.

## Run

```
OUT=<scratch>/ci-lifecycle-run
~/enacex/bin/enx-lock db    -- <kit>/e2e/ci-lifecycle/run.sh --out $OUT <checkout> C1 C2 C3 C4 C5
~/enacex/bin/enx-lock heavy -- <kit>/e2e/ci-lifecycle/run.sh --out $OUT-c6 --with-c6 <checkout> C6
```

- C1 C2 C3 start throwaway `postgis/postgis:16-3.4-alpine` + `redis:alpine` on free localhost ports (creds `tt_ci` /
  `tt_ci_throwaway`), one fresh database per case, removed with `docker rm -f -v` in a trap.
- C7 and C14 use the same container helper, one fresh database per run; its per-mutation output and diff are in `<out>/C7/<name>.{txt,diff}`.
- C4 C5 need no Docker. C5 is bounded by the harness (background + kill at 60s) because this Mac has no timeout.
- C6 runs `scripts/ci-checks.sh` in the checkout and in a temp worktree of `origin/main` (node_modules cloned in; no
  fetch, uses the local `origin/main`). Needs `rg`, docker CLI. Heavy: run under `enx-lock heavy`, separately.
- C1 also requires the T16 pass line and its two `table: 2 sources, priority wins over id order` rows (ingest, refresh) when the checkout has tests/test_t16_vehicle_state_pins.js, and the T44 pass line with no `not ok` when it has the T44 file (TT-49 TC5/TC6 regression); C2 also checks no `*T16_*` Redis keys remain.
- Prereq: `shuttle-tracking-backend/node_modules` installed in the checkout.

## What proves what

| Case | PASS means |
|---|---|
| C1 | exit 0; "N migrations found" and N "Applying migration" lines (N counted from prisma/migrations); T5 and T15 pass lines |
| C2 | second run on the same DB: exit 0, "No pending migrations", no Applying line, both pass lines, routes/vehicles/trips/tracking_sources/tracking_assignments/gps_tracks all empty |
| C3 | scratch copy (never the checkout) with endOperationalTrip's trip update skipped: exit != 0, ERR_ASSERTION/AssertionError in output, no T15 pass line, checkout src still clean |
| C4 | DATABASE_URL unset: exit != 0, message names DATABASE_URL and "is required", migrations not attempted, no pass line |
| C5 | closed port, consent `tt_ci` set so the guard passes and the script reaches migrate: exit != 0, `== Apply migrations ==` printed, not killed at 60s, P1001/connection error, no pass line; elapsed recorded |
| C6 | exit status of ci-checks.sh equal at head and origin/main; lockfiles equal; both exit codes in result.json |
| C8 | (Docker) consent unset on a fresh loopback DB: exit != 0 before migrate with `LIFECYCLE_DB_GUARD_REFUSED`, no `== Apply migrations ==` line, no suite starts (T5/T15/T16/T44 banners absent), psql read-back finds no `_prisma_migrations` table in the database |
| C9 | (no Docker) each suite run directly with `*.example.invalid` host + matching consent: exit != 0 within 15 s (harness-bounded), marker, no `dependency.redis_failed`, no pass line |
| C10 | (no Docker) consent `tt_ci_other`, URL db `tt_ci`: each suite refused with the consent-variable reason, no pass line |
| C7 | temp worktree of HEAD (checkout untouched), TT-49 module shape: unmutated t16 suite exit 0 + pass line; each of 6 mutations alone (a: priority key of `compareSourcesForSelection` inverted in canonical-state.service.ts; b: the one SOURCE_FRESHNESS_WINDOW_MS 60s; d: SOURCE_OFFLINE 10 min; e: TRIP_INACTIVITY 30 min; f: ingest stale source nulled; g: ingest `.sort(compareSourcesForSelection)` in tracking.service.ts inverted) exit != 0, a `not ok` line, no pass line; a mutation whose old text is not found exactly once FAILS the case. g is also run against t44 (`g-*.t44.txt`) and counts as caught when either suite is red; measured on 0120764 both are red (t16 4 `not ok`, t44 3: the R28 ingest rows), so t16 alone catches g. Docker, 7 builds: run alone with `enx-lock db -- run.sh --out DIR --with-c7 <checkout> C7` (opt-in). Only valid on a head that has `compareSourcesForSelection` (a, g patterns moved with TT-49) |
| C14 | (Docker, only when named) TT-49 tie-break pins: temp worktree of HEAD, one fresh DB per run, unmutated `test_t44_vehicle_state_gap_pins.js` exit 0, T44 pass line, no `not ok`, every R28 row ok (count derived from the checkout's t44 per-path R28 titles, floor 1; at a3bcbcb 4 rows x ingest/refresh = 8: both fresh, both stale, byte-order first stale other fresh, ids differing beyond case = TC1-TC4). Mutation "comparator id key uses localeCompare" (`if (left.id < right.id) return -1;` replaced, applied exactly once): exit != 0, no pass line, `not ok` on R28 rows of both ingest and refresh (measured at c601634 with 3 rows: 5 of 6 not ok; the refresh both-stale row stays ok because refresh names no source). Run alone: `enx-lock db -- run.sh --out DIR <checkout> C14` |
| C11 | (Docker, opt-in `--with-c11`) TT-44 U0 gap pins: `tests/test_t44_vehicle_state_gap_pins.js` passes on a base worktree fixed at ddc7472 (own npm ci, prisma generate, migrate deploy, build; the file is copied from the checkout) and on the checkout, each on its own DB; t16 unchanged vs merge-base with origin/main. Run alone: `enx-lock db -- run.sh --out DIR --with-c11 <checkout> C11` |
| C12 | (Docker) fresh loopback DB, DATABASE_URL = normal URL + one trailing space, consent = db name without the space: `prisma migrate deploy` with the normal URL, then only test_t5_operations.js: exit 0, T5 pass line, no `LIFECYCLE_DB_GUARD_REFUSED` (guard trims the URL like runtime config) |
| C13 | (no Docker) each suite (as C9) with URL `<fixture creds>@localhost:<closed port>/tt_ci ` (trailing space) and consent `tt_ci ` (with the space): exit != 0 within 15 s, marker, consent-variable reason, no connection error text (refused before any DB/Redis connect), no pass line, no credentials in output |

## Gotchas

- TT-49 TC4 (equal priority, one source fresh, one stale: the fresh one wins on both paths) is the t44 R28 row "byte-order first source stale, other fresh", run for ingest and refresh; C1 and C14 prove it.

- The suites t5/t15/t16/t44 refuse unless DATABASE_URL host is loopback AND `LIFECYCLE_DISPOSABLE_DATABASE` equals the DB name. C1/C2/C3/C7 pass it equal to their db_url database; C8 unsets it. The guard's host and consent checks run before any `dist/` import, so C9/C10/C13 need no build and no containers; only an input that passes them loads dist/config/runtime.js (TT-50), and without a build that input is refused with "runtime module could not be loaded".
- `summary.txt` in `--out` is rewritten by each run.sh invocation; copy it between runs sharing one folder.
- C1/C2/C5 run the script in place: it writes `dist/` and regenerates the prisma client (both gitignored).
- Locally `bounded()` in the script is a no-op (no timeout binary), so a hang is only caught by the harness in C5.
- If both C6 runs fail (for example `rg` missing) the case still passes on parity; compare the two output files.
- C11 compares t16 with the merge-base with origin/main, not ddc7472: main gained the TRA-1 guard lines in t16 after ddc7472, and U0 itself carries no guard (base has none).
- C12/C13 (TT-46): the guard trims DATABASE_URL but compares the consent variable verbatim, so a consent value with a trailing space is refused. Without the trim fix (e23c341~1) the guard accepted the C13 inputs; C12 passes only with the trim.

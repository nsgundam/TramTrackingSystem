# Repeatable CI and local checks

The repository keeps its repeatable static and build checks runnable from one command. From the
repository root, install both lockfile-defined dependency sets, then run:

```bash
npm ci --prefix shuttle-tracking-backend
npm ci --prefix shuttle-tracking-web
bash scripts/ci-checks.sh
```

The command blocks on:

- backend TypeScript build, boundary/redaction tests, and `prisma validate`;
- frontend lint and production build;
- development and production Compose parsing with `env.example`; and
- a static check against dynamic error/request/configuration values in backend console calls.

The backend test output includes the `schemaVersion: 1` operational-signal redaction contract
test. Operational events are best-effort JSON lines with a server-generated `correlationId`, stable
event and outcome values, and bounded source/vehicle identifiers. They never include request bodies,
coordinates, URLs, headers, credentials, hashes, or exception messages.

The checks do not start a database, Redis, or application process. The configured pipeline smoke
remains the disposable-stack evidence described in
[`pipeline-smoke-tests.md`](pipeline-smoke-tests.md); vendor monitoring, alert routing, and
production recovery require separately authorized operational evidence.

## Lifecycle integration job

The `lifecycle` CI job runs beside `checks` on the same triggers. It starts disposable
`postgis/postgis:16-3.4-alpine` and `redis:alpine` service containers with test-only credentials
(`tt_ci`), then runs `scripts/ci-lifecycle.sh`: the backend build, the disposable-database guard
(`tests/helpers/assert-disposable-database.js`, which refuses a non-loopback database or one not
named in `LIFECYCLE_DISPOSABLE_DATABASE`), `prisma migrate deploy`, and the four database/Redis
suites `tests/test_t5_operations.js`, `tests/test_t15_tracking_lifecycle.js`,
`tests/test_t16_vehicle_state_pins.js` and `tests/test_t44_vehicle_state_gap_pins.js`.
The first failing step fails the job.

To run it locally against disposable containers (choose free ports):

```bash
docker run -d --name tt-ci-db -e POSTGRES_USER=tt_ci -e POSTGRES_PASSWORD=tt_ci \
  -e POSTGRES_DB=tt_ci -p 55432:5432 postgis/postgis:16-3.4-alpine
docker run -d --name tt-ci-redis -p 56379:6379 redis:alpine
npm ci --prefix shuttle-tracking-backend
DATABASE_URL=postgres://tt_ci:tt_ci@localhost:55432/tt_ci \
REDIS_URL=redis://localhost:56379 \
LIFECYCLE_DISPOSABLE_DATABASE=tt_ci \
  bash scripts/ci-lifecycle.sh
docker rm -f -v tt-ci-db tt-ci-redis
```

The script exits non-zero with a message when `DATABASE_URL` or `REDIS_URL` is unset. Wait for the
database to accept connections (`docker exec tt-ci-db pg_isready -U tt_ci`) before running it.

Runtime: about 40 s per run (41 s and 42 s on the first two runs, PR #13, ubuntu-latest).

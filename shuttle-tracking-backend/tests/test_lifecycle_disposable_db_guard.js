import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const backendUrl = new URL('..', import.meta.url);
const backendRoot = fileURLToPath(backendUrl);
const MARKER = 'LIFECYCLE_DB_GUARD_REFUSED';
const CI_SCRIPT = '../scripts/ci-lifecycle.sh';
const SUITES = [...new Set(
  [...readFileSync(new URL(CI_SCRIPT, backendUrl), 'utf8')
    .matchAll(/\bnode\s+(tests\/[\w.-]+\.js)\b/g)].map((match) => match[1]),
)];
assert.ok(SUITES.length > 0, `no "node tests/<file>.js" suite found in ${CI_SCRIPT}`);
for (const suite of SUITES) {
  assert.ok(existsSync(new URL(suite, backendUrl)), `${CI_SCRIPT} runs ${suite}, which does not exist`);
}
console.log(`lifecycle suites from ${CI_SCRIPT}: ${SUITES.join(', ')}`);
const USER = 'guardfixtureuser';
const PASSWORD = 'guardfixturesecret';

function runSuite(suite, { databaseUrl, consent }) {
  const env = {
    PATH: process.env.PATH,
    DOTENV_CONFIG_PATH: '/nonexistent/guard-test.env',
    DATABASE_URL: databaseUrl,
    REDIS_URL: 'redis://redis.example.invalid:6379',
  };
  if (consent !== undefined) env.LIFECYCLE_DISPOSABLE_DATABASE = consent;
  const result = spawnSync(process.execPath, [suite], {
    cwd: backendRoot,
    env,
    encoding: 'utf8',
    timeout: 8000,
  });
  return { ...result, output: `${result.stdout}${result.stderr}` };
}

const refusedCases = [
  ['remote host with matching consent', {
    databaseUrl: `postgres://${USER}:${PASSWORD}@prod-db.example.invalid:5432/tt_ci`,
    consent: 'tt_ci',
  }],
  ['loopback host without consent', {
    databaseUrl: `postgres://${USER}:${PASSWORD}@127.0.0.1:5432/tt_ci`,
  }],
  ['localhost with consent naming a different database', {
    databaseUrl: `postgres://${USER}:${PASSWORD}@localhost:5432/tt_ci`,
    consent: 'tt_ci_other',
  }],
  ['host query parameter overriding a loopback host', {
    databaseUrl: `postgres://${USER}:${PASSWORD}@localhost:5432/tt_ci?host=postgres.example.invalid`,
    consent: 'tt_ci',
  }],
  ['unix socket host query parameter', {
    databaseUrl: `postgres://${USER}:${PASSWORD}@localhost:5432/tt_ci?host=/cloudsql/proj:region:inst`,
    consent: 'tt_ci',
  }],
  ['out-of-range loopback octet', {
    databaseUrl: `postgres://${USER}:${PASSWORD}@127.0.0.999:5432/tt_ci`,
    consent: 'tt_ci',
  }],
  ['percent-encoded database name with its decoded form as consent', {
    databaseUrl: `postgres://${USER}:${PASSWORD}@localhost:5432/qa%2Ftrips`,
    consent: 'qa/trips',
  }],
  ['invalid percent-encoding in the database name', {
    databaseUrl: `postgres://${USER}:${PASSWORD}@localhost:5432/qa%ZZ`,
  }],
  ['slash in the database path', {
    databaseUrl: `postgres://${USER}:${PASSWORD}@localhost:5432/qa/trips`,
    consent: 'qa/trips',
  }],
  ['non-postgres scheme', {
    databaseUrl: `http://${USER}:${PASSWORD}@localhost:5432/tt_ci`,
    consent: 'tt_ci',
  }],
  ['empty authority with host query parameter', {
    databaseUrl: 'postgres:///tt_ci?host=localhost',
    consent: 'tt_ci',
  }],
  ['malformed URL', {
    databaseUrl: `${USER}:${PASSWORD}@@not a url`,
    consent: 'tt_ci',
  }],
];

for (const suite of SUITES) {
  for (const [name, options] of refusedCases) {
    const result = runSuite(suite, options);
    const label = `${suite}: ${name}`;
    assert.equal(result.error, undefined, `${label}: suite must exit by itself`);
    assert.notEqual(result.status, 0, `${label}: must exit non-zero`);
    assert.ok(result.output.includes(MARKER), `${label}: must name the guard`);
    assert.ok(!result.output.includes('dependency.redis_failed'), `${label}: must not reach Redis`);
    assert.ok(
      !/RuntimeConfigurationError|Invalid runtime configuration/.test(result.output),
      `${label}: must not print a raw runtime configuration error`,
    );
    assert.ok(!/URIError/.test(result.output), `${label}: must refuse with the guard, not a raw parse error`);
    assert.ok(!/connect/i.test(result.output), `${label}: must not log a connection attempt`);
    assert.ok(!result.output.includes(USER), `${label}: must not leak the URL username`);
    assert.ok(!result.output.includes(PASSWORD), `${label}: must not leak the URL password`);
  }
}


// scripts/ci-lifecycle.sh itself, with npx, npm and the suites stubbed so that only the guard really runs
// (dist/ is the one the surrounding build produced; the npm stub does not rebuild it).
const stubDir = mkdtempSync(join(tmpdir(), 'ci-lifecycle-stubs-'));
const stubLog = join(stubDir, 'calls.log');
const stubFiles = {
  npx: '#!/bin/sh\necho "npx $*" >> "$STUB_LOG"\nexit 0\n',
  npm: '#!/bin/sh\necho "npm $*" >> "$STUB_LOG"\nexit 0\n',
  node: `#!/bin/sh\necho "node $*" >> "$STUB_LOG"\ncase "$1" in tests/test_*) exit 0;; esac\nexec "${process.execPath}" "$@"\n`,
};
for (const [name, body] of Object.entries(stubFiles)) {
  writeFileSync(join(stubDir, name), body);
  chmodSync(join(stubDir, name), 0o755);
}

const emptyDotenv = join(stubDir, 'empty.env');
writeFileSync(emptyDotenv, '');
const productionDotenv = join(stubDir, 'production.env');
writeFileSync(productionDotenv, [
  'NODE_ENV=production',
  'REDIS_PASSWORD=redis-passphrase-123456789',
  'FRONTEND_URL=https://tram-tracking.rsu.ac.th',
  'JWT_SECRET=jwt-secret-1234567890-abcdefghijklmnopqrstuvwxyz',
  'TTN_WEBHOOK_SECRET=ttn-secret-0987654321-abcdefghijklmnopqrstuvwxyz',
  'TRUST_PROXY=10.20.30.40/32',
  'PORT=3001',
  '',
].join('\n'));

function runLifecycle({ databaseUrl, consent, dotenvPath = emptyDotenv }) {
  writeFileSync(stubLog, '');
  const env = {
    PATH: `${stubDir}:${dirname(process.execPath)}:/usr/bin:/bin`,
    STUB_LOG: stubLog,
    DOTENV_CONFIG_PATH: dotenvPath,
    DATABASE_URL: databaseUrl,
    REDIS_URL: 'redis://redis.example.invalid:6379',
  };
  if (consent !== undefined) env.LIFECYCLE_DISPOSABLE_DATABASE = consent;
  const result = spawnSync('bash', [fileURLToPath(new URL(CI_SCRIPT, backendUrl))], {
    env,
    encoding: 'utf8',
    timeout: 20000,
  });
  const calls = readFileSync(stubLog, 'utf8').split('\n').filter(Boolean);
  return { ...result, output: `${result.stdout}${result.stderr}`, calls };
}

try {
  const migrateCalls = (calls) => calls.filter((call) => call === 'npx prisma migrate deploy');
  const lifecycleRefusals = [
    ['remote host with matching consent', {
      databaseUrl: `postgres://${USER}:${PASSWORD}@prod-db.example.invalid:5432/tt_ci`,
      consent: 'tt_ci',
    }],
    ['loopback host without consent', {
      databaseUrl: `postgres://${USER}:${PASSWORD}@127.0.0.1:5432/tt_ci`,
    }],
    ['loopback host with consent, runtime rejects it once the dotenv file is loaded', {
      databaseUrl: `postgres://${USER}:${PASSWORD}@127.0.0.1:5432/tt_ci`,
      consent: 'tt_ci',
      dotenvPath: productionDotenv,
    }],
  ];
  for (const [name, options] of lifecycleRefusals) {
    const result = runLifecycle(options);
    const label = `ci-lifecycle.sh, ${name}`;
    assert.equal(result.error, undefined, `${label}: script must exit by itself`);
    assert.equal(migrateCalls(result.calls).length, 0, `${label}: prisma migrate deploy must never run (calls: ${result.calls.join(' | ')})`);
    assert.notEqual(result.status, 0, `${label}: must exit non-zero`);
    assert.ok(result.output.includes(MARKER), `${label}: must name the guard`);
    assert.ok(!result.calls.some((call) => call.startsWith('node tests/test_')), `${label}: no suite may start`);
    assert.ok(!result.output.includes(USER) && !result.output.includes(PASSWORD), `${label}: must not leak credentials`);
  }

  const accepted = runLifecycle({
    databaseUrl: `postgres://${USER}:${PASSWORD}@127.0.0.1:5432/tt_ci`,
    consent: 'tt_ci',
  });
  assert.equal(accepted.status, 0, `ci-lifecycle.sh with a disposable database must succeed: ${accepted.output}`);
  assert.equal(migrateCalls(accepted.calls).length, 1, `prisma migrate deploy must run exactly once (calls: ${accepted.calls.join(' | ')})`);
  const trace = `calls: ${accepted.calls.join(' | ')}`;
  const buildIndex = accepted.calls.indexOf('npm run build');
  const migrateIndex = accepted.calls.indexOf('npx prisma migrate deploy');
  const guardIndex = accepted.calls.findIndex((call) => call.startsWith('node ') && !call.startsWith('node tests/test_'));
  const suiteIndexes = SUITES.map((suite) => accepted.calls.indexOf(`node ${suite}`));
  assert.ok(buildIndex >= 0, `the backend must be built (${trace})`);
  assert.ok(guardIndex >= 0, `the guard must run (${trace})`);
  assert.ok(migrateIndex >= 0, `prisma migrate deploy must run (${trace})`);
  assert.ok(suiteIndexes.every((index) => index >= 0), `every lifecycle suite must run (${trace})`);
  assert.ok(buildIndex < guardIndex, `the build must run before the guard (${trace})`);
  assert.ok(guardIndex < migrateIndex, `the guard must run before prisma migrate deploy (${trace})`);
  assert.ok(suiteIndexes.every((index) => migrateIndex < index), `prisma migrate deploy must run before every suite (${trace})`);
} finally {
  rmSync(stubDir, { recursive: true, force: true });
}

const { assertDisposableDatabase } = await import('./helpers/disposable-database.js');

for (const host of ['127.0.0.1', '127.255.0.3', 'localhost', '[::1]']) {
  assert.doesNotThrow(
    () => assertDisposableDatabase({
      DATABASE_URL: `postgres://${USER}:${PASSWORD}@${host}:5432/tt_ci`,
      LIFECYCLE_DISPOSABLE_DATABASE: 'tt_ci',
    }),
    `${host} with matching consent must be allowed`,
  );
}

for (const [name, options] of refusedCases) {
  assert.throws(
    () => assertDisposableDatabase({
      DATABASE_URL: options.databaseUrl,
      ...(options.consent === undefined ? {} : { LIFECYCLE_DISPOSABLE_DATABASE: options.consent }),
    }),
    (error) => error instanceof Error
      && error.message.includes(MARKER)
      && !error.message.includes(USER)
      && !error.message.includes(PASSWORD),
    `guard must refuse: ${name}`,
  );
}

const loopbackUrl = `postgres://${USER}:${PASSWORD}@localhost:5432/tt_ci`;
const guardEnv = (extra) => ({ DATABASE_URL: loopbackUrl, LIFECYCLE_DISPOSABLE_DATABASE: 'tt_ci', ...extra });
const refusalFor = (env) => {
  try {
    assertDisposableDatabase(env);
  } catch (error) {
    return error;
  }
  return undefined;
};

assert.doesNotThrow(
  () => assertDisposableDatabase(guardEnv({
    NODE_ENV: 'test',
    REDIS_URL: 'redis://redis:6379',
    FRONTEND_URL: 'https://tram-tracking.rsu.ac.th',
    TRUST_PROXY: '10.20.30.40/32',
    PORT: '3001',
  })),
  'a loopback URL with otherwise valid runtime variables must be allowed',
);

// Runtime refuses a loopback database in production, so the repo's valid production fixture
// (tests/test_t9_runtime_config.js) pointed at a loopback DB must be refused for DATABASE_URL only.
const productionFixture = {
  NODE_ENV: 'production',
  REDIS_URL: 'redis://redis:6379',
  REDIS_PASSWORD: 'redis-passphrase-123456789',
  JWT_SECRET: 'jwt-secret-1234567890-abcdefghijklmnopqrstuvwxyz',
  TTN_WEBHOOK_SECRET: 'ttn-secret-0987654321-abcdefghijklmnopqrstuvwxyz',
  FRONTEND_URL: 'https://tram-tracking.rsu.ac.th',
  TRUST_PROXY: '10.20.30.40/32,2001:db8::40/128',
  PORT: '3001',
};
const fieldRefusals = [
  ['production environment with a loopback database', productionFixture, 'DATABASE_URL'],
  ['unrelated invalid PORT', { PORT: 'auto' }, 'PORT'],
  ['invalid NODE_ENV', { NODE_ENV: 'staging' }, 'NODE_ENV'],
];
for (const [name, extra, field] of fieldRefusals) {
  const error = refusalFor(guardEnv(extra));
  assert.ok(error?.message.includes(MARKER), `guard must refuse: ${name}`);
  assert.ok(error.message.includes(`runtime rejects ${field}.`), `${name}: reason must name ${field}`);
  assert.ok(!error.message.includes(USER) && !error.message.includes(PASSWORD), `${name}: reason must not leak credentials`);
  assert.ok(!/RuntimeConfigurationError|Invalid runtime configuration/.test(error.message), `${name}: no raw runtime error`);
}

// A copy of the guard one directory deeper resolves ../../dist to tests/dist, which does not exist.
const unbuiltDir = pathToFileURL(`${mkdtempSync(fileURLToPath(new URL('./helpers/unbuilt-copy-', import.meta.url)))}/`);
try {
  copyFileSync(new URL('./helpers/disposable-database.js', import.meta.url), new URL('disposable-database.js', unbuiltDir));
  const { assertDisposableDatabase: assertUnbuilt } = await import(new URL('disposable-database.js', unbuiltDir));
  const unbuiltRefusals = [
    ['remote host', `postgres://${USER}:${PASSWORD}@prod-db.example.invalid:5432/tt_ci`, 'tt_ci', /loopback/],
    ['consent naming a different database', `postgres://${USER}:${PASSWORD}@localhost:5432/tt_ci`, 'tt_ci_other', /LIFECYCLE_DISPOSABLE_DATABASE/],
    ['loopback URL with matching consent (fail closed)', `postgres://${USER}:${PASSWORD}@localhost:5432/tt_ci`, 'tt_ci', /runtime module could not be loaded/],
  ];
  for (const [name, databaseUrl, consent, reason] of unbuiltRefusals) {
    assert.throws(
      () => assertUnbuilt({ DATABASE_URL: databaseUrl, LIFECYCLE_DISPOSABLE_DATABASE: consent }),
      (error) => error instanceof Error
        && error.message.includes(MARKER)
        && reason.test(error.message)
        && !error.message.includes(USER)
        && !error.message.includes(PASSWORD),
      `without a build the guard must still refuse with its reason: ${name}`,
    );
  }
} finally {
  rmSync(unbuiltDir, { recursive: true, force: true });
}

const { parseRuntimeConfig } = await import('../dist/config/runtime.js');

const LOOPBACK_ORACLE_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const isLoopbackOracle = (host) => host === 'localhost'
  || host === '::1'
  || host === '[::1]'
  || (LOOPBACK_ORACLE_V4.test(host) && host.split('.').every((octet) => Number(octet) <= 255));

function runtimeOracleAccepts(env) {
  try {
    const { host, database } = new pg.Client({ connectionString: parseRuntimeConfig(env).databaseUrl });
    return typeof host === 'string'
      && isLoopbackOracle(host)
      && Boolean(database)
      && env.LIFECYCLE_DISPOSABLE_DATABASE === database;
  } catch {
    return false;
  }
}

// scripts/ci-lifecycle.sh runs the guard through tests/helpers/assert-disposable-database.js before `prisma migrate deploy`, so migrate sees the same URL decision as the suites.
const base = `postgres://${USER}:${PASSWORD}@localhost:5432/tt_ci`;
const differentialCases = [
  ['plain localhost', base, 'tt_ci'],
  ['trailing space, consent without space', `${base} `, 'tt_ci'],
  ['trailing space, consent with space', `${base} `, 'tt_ci '],
  ['leading space', ` ${base}`, 'tt_ci'],
  ['trailing newline', `${base}\n`, 'tt_ci'],
  ['trailing tab', `${base}\t`, 'tt_ci'],
  ['host query override', `${base}?host=postgres.example.invalid`, 'tt_ci'],
  ['percent-encoded database name', `postgres://${USER}:${PASSWORD}@localhost:5432/qa%2Ftrips`, 'qa/trips'],
  ['slash in the database path', `postgres://${USER}:${PASSWORD}@localhost:5432/qa/trips`, 'qa/trips'],
  ['non-postgres scheme', `http://${USER}:${PASSWORD}@localhost:5432/tt_ci`, 'tt_ci'],
  ['empty authority with host query parameter', 'postgres:///tt_ci?host=localhost', 'tt_ci'],
  ['bracketed IPv6 loopback', `postgres://${USER}:${PASSWORD}@[::1]:5432/tt_ci`, 'tt_ci'],
  ['loopback 127.255.0.3', `postgres://${USER}:${PASSWORD}@127.255.0.3:5432/tt_ci`, 'tt_ci'],
  ['remote host with matching consent', `postgres://${USER}:${PASSWORD}@prod-db.example.invalid:5432/tt_ci`, 'tt_ci'],
];

for (const [name, databaseUrl, consent] of differentialCases) {
  const env = { DATABASE_URL: databaseUrl, LIFECYCLE_DISPOSABLE_DATABASE: consent, NODE_ENV: 'test' };
  let guardAccepts = true;
  try {
    assertDisposableDatabase(env);
  } catch {
    guardAccepts = false;
  }
  assert.equal(
    guardAccepts,
    runtimeOracleAccepts(env),
    `guard must agree with runtime parseRuntimeConfig + pg on: ${name}`,
  );
}

assert.throws(
  () => assertDisposableDatabase({
    DATABASE_URL: '   ',
    LIFECYCLE_DISPOSABLE_DATABASE: 'shuttle_tracking',
    NODE_ENV: 'test',
  }),
  (error) => error instanceof Error && error.message.includes(MARKER),
  'guard must refuse a blank DATABASE_URL even though runtime falls back to its development default',
);

assert.throws(
  () => assertDisposableDatabase({ LIFECYCLE_DISPOSABLE_DATABASE: 'shuttle_tracking' }),
  (error) => error instanceof Error && error.message.includes(MARKER),
  'guard must refuse a missing DATABASE_URL',
);

console.log('lifecycle disposable database guard tests passed');

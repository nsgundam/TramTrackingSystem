import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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
    assert.ok(!/URIError/.test(result.output), `${label}: must refuse with the guard, not a raw parse error`);
    assert.ok(!/connect/i.test(result.output), `${label}: must not log a connection attempt`);
    assert.ok(!result.output.includes(USER), `${label}: must not leak the URL username`);
    assert.ok(!result.output.includes(PASSWORD), `${label}: must not leak the URL password`);
  }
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
    LIFECYCLE_DISPOSABLE_DATABASE: 'tt_ci',
    NODE_ENV: 'test',
  }),
  (error) => error instanceof Error && error.message.includes(MARKER),
  'guard must refuse a blank DATABASE_URL even though runtime falls back to its development default',
);

assert.throws(
  () => assertDisposableDatabase({ LIFECYCLE_DISPOSABLE_DATABASE: 'tt_ci' }),
  (error) => error instanceof Error && error.message.includes(MARKER),
  'guard must refuse a missing DATABASE_URL',
);

console.log('lifecycle disposable database guard tests passed');

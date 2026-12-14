import pg from 'pg';
import { createRequire } from 'node:module';

const MARKER = 'LIFECYCLE_DB_GUARD_REFUSED';
const CONSENT_VAR = 'LIFECYCLE_DISPOSABLE_DATABASE';

const RUNTIME_MODULE = '../../dist/config/runtime.js';

const LOOPBACK_V4 = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isLoopbackHost(host) {
  if (host === 'localhost' || host === '::1' || host === '[::1]') return true;
  const match = LOOPBACK_V4.exec(host);
  return match !== null && match.slice(1).every((octet) => Number(octet) <= 255);
}

function refuse(reason) {
  return new Error(
    `${MARKER}: ${reason}. Lifecycle suites mutate and delete data, so they run only against a loopback `
    + `database whose name is given in ${CONSENT_VAR}.`,
  );
}

export function assertDisposableDatabase(env = process.env) {
  const connectionString = env.DATABASE_URL?.trim();
  if (!connectionString) throw refuse('DATABASE_URL is missing');

  let host;
  let database;
  try {
    ({ host, database } = new pg.Client({ connectionString }));
  } catch {
    throw refuse('DATABASE_URL cannot be parsed');
  }

  if (typeof host !== 'string' || !isLoopbackHost(host)) {
    throw refuse('the DATABASE_URL host is not loopback');
  }
  if (!database || env[CONSENT_VAR] !== database) {
    throw refuse(`${CONSENT_VAR} is not set to the DATABASE_URL database name`);
  }

  let parseRuntimeConfig;
  try {
    ({ parseRuntimeConfig } = createRequire(import.meta.url)(RUNTIME_MODULE));
  } catch (error) {
    const cause = error?.code === 'ERR_REQUIRE_ESM'
      ? 'require(esm) is unavailable on this Node'
      : error?.code === 'MODULE_NOT_FOUND' || error?.code === 'ERR_MODULE_NOT_FOUND'
        ? 'dist/ is missing, so the backend is not built'
        : 'it failed to load';
    throw refuse(`the runtime module could not be loaded (${cause}), so DATABASE_URL cannot be validated`);
  }
  try {
    parseRuntimeConfig(env);
  } catch (error) {
    const field = typeof error?.field === 'string' && /^[A-Z_]+$/.test(error.field) ? error.field : undefined;
    throw refuse(field ? `runtime rejects ${field}` : 'the runtime configuration is rejected');
  }
}

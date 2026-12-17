import 'dotenv/config';
import { assertDisposableDatabase } from './disposable-database.js';

try {
  assertDisposableDatabase(process.env);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'LIFECYCLE_DB_GUARD_REFUSED: the guard failed');
  process.exit(1);
}

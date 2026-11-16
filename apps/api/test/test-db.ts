import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { config } from '../src/config.js';
import type { Db } from '../src/db/db.module.js';
import * as schema from '../src/db/schema.js';

/**
 * Connects to the test database and brings it up to the latest migration.
 * Integration specs empty tables freely, so this refuses to run against the real one.
 */
export async function openTestDb(): Promise<Db> {
  if (config.testDatabaseUrl === config.databaseUrl) {
    throw new Error('TEST_DATABASE_URL must not be the same as DATABASE_URL');
  }
  const db = drizzle({ connection: config.testDatabaseUrl, schema });
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
  });
  return db;
}

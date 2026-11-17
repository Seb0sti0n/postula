import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { config } from '../config.js';

// Runs before the API starts in production, where drizzle-kit (a dev dependency) is not installed.
// The migrations assume pgvector is enabled, so a fresh database gets it here.
const db = drizzle({ connection: config.databaseUrl });
try {
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS vector`);
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
  });
} finally {
  await db.$client.end();
}

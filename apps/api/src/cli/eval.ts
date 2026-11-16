import { statSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { config } from '../config.js';
import * as schema from '../db/schema.js';
import { freezeSnapshot } from '../evals/snapshot.js';

// `pnpm eval <command>`: matching evaluation tools. Runs without starting Nest.
// Compiled to dist/cli/eval.js, so apps/api is two levels up.
const apiDir = join(import.meta.dirname, '..', '..');
const command = process.argv[2];

try {
  if (command === 'freeze') {
    const db = drizzle({ connection: config.databaseUrl, schema });
    try {
      const dir = join(apiDir, 'evals', 'snapshot');
      const { count } = await freezeSnapshot(db, dir, new Date());
      const kb = statSync(join(dir, 'processes.jsonl.gz')).size / 1024;
      console.log(`Froze ${count} processes (${kb.toFixed(0)} KB) into ${dir}`);
    } finally {
      await db.$client.end();
    }
  } else {
    throw new Error(`Unknown command "${command ?? ''}". Available: freeze`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

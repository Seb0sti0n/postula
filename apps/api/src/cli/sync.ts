import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { SyncJob } from '../sync/sync.cron.js';

// `pnpm sync`: one sync + embedding run, then exit. Exits 1 if the sync fails.
// stdout carries only the report (one JSON line); warnings and errors go to stderr.
const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['warn', 'error'],
});
try {
  const report = await app.get(SyncJob).runOnce();
  console.log(JSON.stringify(report));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await app.close();
}

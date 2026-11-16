import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Config } from './config.js';

/** Shared by main.ts and the e2e tests, so the tests run the real setup. */
export function configureApp(
  app: NestExpressApplication,
  config: Pick<Config, 'trustProxy'>,
): void {
  app.setGlobalPrefix('api');
  // One hop (Coolify's proxy): `true` would trust the client's own X-Forwarded-For and let it dodge the quota.
  if (config.trustProxy) app.set('trust proxy', 1);
}

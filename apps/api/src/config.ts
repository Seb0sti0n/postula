import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export type Config = {
  databaseUrl: string;
  /** Tests truncate this database; reading it throws unless TEST_DATABASE_URL is set. */
  readonly testDatabaseUrl: string;
  socrataAppToken: string | null;
  ollamaUrl: string;
  anthropicApiKey: string | null;
  rerankModel: string;
  judgeModel: string;
  syncCron: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const required = (name: string): string => {
    const value = env[name];
    if (!value)
      throw new Error(`Missing required environment variable ${name}`);
    return value;
  };
  return {
    databaseUrl: required('DATABASE_URL'),
    get testDatabaseUrl() {
      return required('TEST_DATABASE_URL');
    },
    socrataAppToken: env.SOCRATA_APP_TOKEN || null,
    ollamaUrl: env.OLLAMA_URL || 'http://localhost:11434',
    anthropicApiKey: env.ANTHROPIC_API_KEY || null,
    rerankModel: env.RERANK_MODEL || 'claude-haiku-5-5',
    judgeModel: env.JUDGE_MODEL || 'claude-opus-5-5',
    syncCron: env.SYNC_CRON || '0 5 * * *',
  };
}

// One .env at the repo root serves the API, the CLI, drizzle-kit and the tests.
// Variables already set in the environment win over the file.
const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

export const config = loadConfig();

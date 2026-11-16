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
  llmMonthlyBudgetUsd: number;
  llmMatchesPerIpPerDay: number;
  llmChatMessagesPerIpPerDay: number;
  trustProxy: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const required = (name: string): string => {
    const value = env[name];
    if (!value)
      throw new Error(`Missing required environment variable ${name}`);
    return value;
  };
  const positive = (name: string, fallback: number, integer = false) => {
    const raw = env[name];
    if (!raw) return fallback;
    const value = Number(raw);
    if (
      !Number.isFinite(value) ||
      value <= 0 ||
      (integer && !Number.isInteger(value))
    )
      throw new Error(
        `${name} must be a positive ${integer ? 'integer' : 'number'}, got "${raw}"`,
      );
    return value;
  };
  const flag = (name: string): boolean => {
    const raw = env[name];
    if (!raw || raw === 'false') return false;
    if (raw === 'true') return true;
    throw new Error(`${name} must be "true" or "false", got "${raw}"`);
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
    llmMonthlyBudgetUsd: positive('LLM_MONTHLY_BUDGET_USD', 10),
    llmMatchesPerIpPerDay: positive('LLM_MATCHES_PER_IP_PER_DAY', 20, true),
    llmChatMessagesPerIpPerDay: positive(
      'LLM_CHAT_MESSAGES_PER_IP_PER_DAY',
      30,
      true,
    ),
    trustProxy: flag('TRUST_PROXY'),
  };
}

// One .env at the repo root serves the API, the CLI, drizzle-kit and the tests.
// Variables already set in the environment win over the file.
const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

export const config = loadConfig();

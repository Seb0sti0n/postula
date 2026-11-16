import { loadConfig } from './config.js';

describe('loadConfig', () => {
  const env = { DATABASE_URL: 'postgres://u:p@localhost:5432/app' };

  it('throws when DATABASE_URL is missing', () => {
    expect(() => loadConfig({})).toThrow('DATABASE_URL');
  });

  it('treats an empty Socrata token as no token', () => {
    expect(
      loadConfig({ ...env, SOCRATA_APP_TOKEN: '' }).socrataAppToken,
    ).toBeNull();
  });

  it('defaults Ollama and the cron schedule', () => {
    const config = loadConfig(env);
    expect(config.ollamaUrl).toBe('http://localhost:11434');
    expect(config.syncCron).toBe('0 5 * * *');
  });

  it('treats an empty Anthropic key as no key', () => {
    expect(
      loadConfig({ ...env, ANTHROPIC_API_KEY: '' }).anthropicApiKey,
    ).toBeNull();
  });

  it('defaults the rerank and judge models', () => {
    const config = loadConfig(env);
    expect(config.rerankModel).toBe('claude-haiku-5-5');
    expect(config.judgeModel).toBe('claude-opus-5-5');
  });

  it('refuses to hand out a test database URL that is not set', () => {
    expect(() => loadConfig(env).testDatabaseUrl).toThrow('TEST_DATABASE_URL');
  });
});

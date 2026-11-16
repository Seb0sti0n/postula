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

  it('defaults budget 10 and 20 searches per IP', () => {
    const config = loadConfig(env);
    expect(config.llmMonthlyBudgetUsd).toBe(10);
    expect(config.llmMatchesPerIpPerDay).toBe(20);
    expect(
      loadConfig({ ...env, LLM_MONTHLY_BUDGET_USD: '' }).llmMonthlyBudgetUsd,
    ).toBe(10);
    expect(
      loadConfig({ ...env, LLM_MONTHLY_BUDGET_USD: '2.5' }).llmMonthlyBudgetUsd,
    ).toBe(2.5);
  });

  it('rejects a non-positive budget', () => {
    for (const value of ['0', '-1', 'abc', 'Infinity']) {
      expect(() =>
        loadConfig({ ...env, LLM_MONTHLY_BUDGET_USD: value }),
      ).toThrow('LLM_MONTHLY_BUDGET_USD');
    }
  });

  it('rejects a per-IP limit that is not a positive integer', () => {
    for (const value of ['0', '-3', '1.5', 'abc']) {
      expect(() =>
        loadConfig({ ...env, LLM_MATCHES_PER_IP_PER_DAY: value }),
      ).toThrow('LLM_MATCHES_PER_IP_PER_DAY');
    }
  });

  it('defaults 30 chat messages per connection', () => {
    expect(loadConfig(env).llmChatMessagesPerIpPerDay).toBe(30);
  });

  it('rejects a chat limit that is not a positive integer', () => {
    for (const value of ['0', '-3', '1.5', 'abc']) {
      expect(() =>
        loadConfig({ ...env, LLM_CHAT_MESSAGES_PER_IP_PER_DAY: value }),
      ).toThrow('LLM_CHAT_MESSAGES_PER_IP_PER_DAY');
    }
  });

  it('reads TRUST_PROXY strictly, empty meaning false', () => {
    expect(loadConfig({ ...env, TRUST_PROXY: '' }).trustProxy).toBe(false);
    expect(loadConfig({ ...env, TRUST_PROXY: 'false' }).trustProxy).toBe(false);
    expect(loadConfig({ ...env, TRUST_PROXY: 'true' }).trustProxy).toBe(true);
    for (const value of ['1', 'TRUE', 'yes'])
      expect(() => loadConfig({ ...env, TRUST_PROXY: value })).toThrow(
        'TRUST_PROXY',
      );
  });
});

import { PRICES_USD_PER_MTOK, costUsd } from './prices.js';

describe('costUsd', () => {
  it('prices input and output tokens per million', () => {
    expect(
      costUsd('claude-haiku-5-5', {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      }),
    ).toBeCloseTo(0.6, 10);
    expect(PRICES_USD_PER_MTOK['claude-opus-5-5']).toEqual({
      input: 4,
      output: 20,
    });
  });

  it('throws for a model it has no price for', () => {
    expect(() =>
      costUsd('gpt-nope', { inputTokens: 1, outputTokens: 1 }),
    ).toThrow(/gpt-nope/);
    expect(() =>
      costUsd('toString', { inputTokens: 1, outputTokens: 1 }),
    ).toThrow(/toString/);
  });
});

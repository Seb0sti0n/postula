/** Anthropic list prices, USD per million tokens. */
export const PRICES_USD_PER_MTOK: Record<
  string,
  { input: number; output: number }
> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-opus-5-5': { input: 4, output: 20 },
};

/** Dollar cost of `usage` on `model`; throws for a model with no price, so spend is never silently zero. */
export function costUsd(
  model: string,
  usage: { inputTokens: number; outputTokens: number },
): number {
  if (!Object.hasOwn(PRICES_USD_PER_MTOK, model)) {
    throw new Error(
      `No price for model "${model}"; add it to PRICES_USD_PER_MTOK in src/llm/prices.ts`,
    );
  }
  const price = PRICES_USD_PER_MTOK[model];
  return (
    (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1e6
  );
}

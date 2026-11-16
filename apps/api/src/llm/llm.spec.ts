import { z } from 'zod';

const generateText = vi.fn();
vi.mock('ai', async (original) => ({
  ...(await original<typeof import('ai')>()),
  generateText: (...args: unknown[]) => generateText(...args),
}));

const { AiSdkLlm } = await import('./llm.js');

const request = {
  model: 'claude-haiku-5-5',
  system: 's',
  prompt: 'p',
  schema: z.object({ ok: z.boolean() }),
  schemaName: 'Ok',
};

describe('AiSdkLlm', () => {
  beforeEach(() => {
    generateText.mockReset();
  });

  it('sends no temperature and a timeout signal', async () => {
    generateText.mockResolvedValue({
      output: { ok: true },
      usage: { inputTokens: 3, outputTokens: 4 },
    });
    const out = await new AiSdkLlm('key').generateObject(request);
    const [args] = generateText.mock.calls[0];
    expect(args).not.toHaveProperty('temperature');
    expect(args.abortSignal).toBeInstanceOf(AbortSignal);
    expect(out).toEqual({
      object: { ok: true },
      usage: { inputTokens: 3, outputTokens: 4 },
    });
  });

  it('fails when the call outlives timeoutMs', async () => {
    generateText.mockImplementation((args: { abortSignal: AbortSignal }) => {
      return new Promise((_, reject) =>
        args.abortSignal.addEventListener('abort', () =>
          reject(args.abortSignal.reason),
        ),
      );
    });
    const llm = new AiSdkLlm('key', { timeoutMs: 5 });
    await expect(llm.generateObject(request)).rejects.toThrow(/timeout|abort/i);
  });
});

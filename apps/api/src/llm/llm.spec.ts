import { z } from 'zod';

const generateText = vi.fn();
const streamText = vi.fn();
vi.mock('ai', async (original) => ({
  ...(await original<typeof import('ai')>()),
  generateText: (...args: unknown[]) => generateText(...args),
  streamText: (...args: unknown[]) => streamText(...args),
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

  describe('streamArray', () => {
    const arrayRequest = {
      model: 'claude-haiku-5-5',
      system: 's',
      prompt: 'p',
      element: z.object({ id: z.string() }),
      schemaName: 'Item',
    };
    const never = new Promise<never>(() => {});
    async function* items(n: number, failAt?: number) {
      for (let i = 0; i < n; i++) {
        if (i === failAt) throw new Error('stream broke');
        yield { id: String(i) };
      }
    }
    const collect = async <T>(elements: AsyncIterable<T>) => {
      const out: T[] = [];
      for await (const e of elements) out.push(e);
      return out;
    };

    beforeEach(() => streamText.mockReset());

    it('streams the elements with no temperature, a timeout signal and an array output', async () => {
      streamText.mockReturnValue({
        elementStream: items(2),
        output: Promise.resolve([{ id: '0' }, { id: '1' }]),
        usage: Promise.resolve({ inputTokens: 3, outputTokens: undefined }),
      });
      const stream = new AiSdkLlm('key').streamArray(arrayRequest);
      expect(await collect(stream.elements)).toEqual([
        { id: '0' },
        { id: '1' },
      ]);
      expect(await stream.usage).toEqual({ inputTokens: 3, outputTokens: 0 });
      const [args] = streamText.mock.calls[0];
      expect(args).not.toHaveProperty('temperature');
      expect(args.abortSignal).toBeInstanceOf(AbortSignal);
      expect(args.output.name).toBe('array');
    });

    it('usage settles when the consumer stops early', async () => {
      streamText.mockReturnValue({
        elementStream: items(10),
        output: never,
        usage: never,
      });
      const stream = new AiSdkLlm('key').streamArray(arrayRequest);
      for await (const _ of stream.elements) break;
      expect(await stream.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
    });

    it('usage settles when the stream errors', async () => {
      streamText.mockReturnValue({
        elementStream: items(3, 1),
        output: never,
        usage: never,
      });
      const stream = new AiSdkLlm('key').streamArray(arrayRequest);
      await expect(collect(stream.elements)).rejects.toThrow('stream broke');
      expect(await stream.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
    });

    it('rethrows an error reported through onError instead of ending quietly', async () => {
      streamText.mockImplementation(
        (args: { onError: (e: { error: unknown }) => void }) => ({
          elementStream: (async function* () {
            yield { id: '0' };
            args.onError({ error: new Error('overloaded') });
          })(),
          output: never,
          usage: never,
        }),
      );
      const stream = new AiSdkLlm('key').streamArray(arrayRequest);
      await expect(collect(stream.elements)).rejects.toThrow('overloaded');
      expect(await stream.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
    });

    it('a cut-off answer is an error, not a complete stream', async () => {
      streamText.mockReturnValue({
        elementStream: items(1),
        get output() {
          return Promise.reject(new Error('No output generated'));
        },
        usage: never,
      });
      const stream = new AiSdkLlm('key').streamArray(arrayRequest);
      await expect(collect(stream.elements)).rejects.toThrow('No output');
    });

    it('aborts the request when the consumer stops early', async () => {
      streamText.mockReturnValue({
        elementStream: items(10),
        output: never,
        usage: never,
      });
      const stream = new AiSdkLlm('key').streamArray(arrayRequest);
      const [args] = streamText.mock.calls[0];
      for await (const _ of stream.elements) {
        expect(args.abortSignal.aborted).toBe(false);
        break;
      }
      expect(args.abortSignal.aborted).toBe(true);
      expect(await stream.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
    });

    it('aborts the request when the consumer stops before the first element', async () => {
      streamText.mockReturnValue({
        elementStream: items(10),
        output: never,
        usage: never,
      });
      const stream = new AiSdkLlm('key').streamArray(arrayRequest);
      await stream.elements[Symbol.asyncIterator]().return?.();
      expect(streamText.mock.calls[0][0].abortSignal.aborted).toBe(true);
    });

    it('does not abort a stream that completes', async () => {
      streamText.mockReturnValue({
        elementStream: items(2),
        output: Promise.resolve([]),
        usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
      });
      const stream = new AiSdkLlm('key').streamArray(arrayRequest);
      await collect(stream.elements);
      expect(streamText.mock.calls[0][0].abortSignal.aborted).toBe(false);
    });
  });

  describe('streamText', () => {
    const textRequest = {
      model: 'claude-haiku-5-5',
      system: 'sys',
      messages: [
        { role: 'user' as const, content: 'hola' },
        { role: 'assistant' as const, content: 'qué tal' },
        { role: 'user' as const, content: 'ok' },
      ],
      schemaName: 'ProcessChat',
    };
    async function* deltas(...parts: string[]) {
      yield* parts;
    }

    beforeEach(() => streamText.mockReset());

    it('streamText yields deltas and settles usage', async () => {
      streamText.mockReturnValue({
        textStream: deltas('Ho', 'la'),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 2 }),
      });
      const stream = new AiSdkLlm('key').streamText(textRequest);
      const out: string[] = [];
      for await (const d of stream.elements) out.push(d);
      expect(out).toEqual(['Ho', 'la']);
      expect(await stream.usage).toEqual({ inputTokens: 5, outputTokens: 2 });
      const [args] = streamText.mock.calls[0];
      expect(args.system).toBe('sys');
      expect(args.messages).toEqual(textRequest.messages);
    });

    it('streamText passes maxOutputTokens and aborts on signal', async () => {
      streamText.mockReturnValue({
        textStream: deltas('a', 'b'),
        usage: new Promise(() => {}),
      });
      const controller = new AbortController();
      new AiSdkLlm('key').streamText({
        ...textRequest,
        signal: controller.signal,
      });
      const [args] = streamText.mock.calls[0];
      expect(args.maxOutputTokens).toBe(8000);
      expect(args.abortSignal.aborted).toBe(false);
      controller.abort();
      expect(args.abortSignal.aborted).toBe(true);
    });
  });
});

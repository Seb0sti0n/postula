import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { FileCachedLlm, LlmCacheMissError } from './file-cached-llm.js';
import type {
  Llm,
  LlmArrayRequest,
  LlmRequest,
  LlmStream,
  LlmTextRequest,
} from './llm.js';

const schema = z.object({ answer: z.string() });
const request: LlmRequest<{ answer: string }> = {
  model: 'm',
  system: 's',
  prompt: 'p',
  schema,
  schemaName: 'Answer',
};

const element = z.object({ id: z.string() });
const arrayRequest: LlmArrayRequest<{ id: string }> = {
  model: 'm',
  system: 's',
  prompt: 'p',
  element,
  schemaName: 'Item',
};

const textRequest: LlmTextRequest = {
  model: 'm',
  system: 's',
  messages: [{ role: 'user', content: 'hola' }],
  schemaName: 'ProcessChat',
};

/** A fake stream of `items`; throws after `failAfter` elements when given. */
function streamOf<T>(items: T[], failAfter?: number): LlmStream<T> {
  return {
    elements: (async function* () {
      for (const [i, item] of items.entries()) {
        if (i === failAfter) throw new Error('stream broke');
        yield item;
      }
    })(),
    usage: Promise.resolve({ inputTokens: 7, outputTokens: 3 }),
  };
}

const collect = async <T>(elements: AsyncIterable<T>) => {
  const out: T[] = [];
  for await (const e of elements) out.push(e);
  return out;
};

describe('FileCachedLlm', () => {
  let dir: string;
  let inner: Llm & {
    generateObject: ReturnType<typeof vi.fn>;
    streamArray: ReturnType<typeof vi.fn>;
    streamText: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'llm-cache-'));
    inner = {
      generateObject: vi.fn().mockResolvedValue({
        object: { answer: 'yes' },
        usage: { inputTokens: 7, outputTokens: 3 },
      }),
      streamText: vi.fn(() => streamOf(['Ho', 'la'])),
      streamArray: vi.fn(
        () => streamOf([{ id: 'a' }, { id: 'b' }]) as LlmStream<never>,
      ),
    };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('calls the inner LLM once and replays the answer', async () => {
    const llm = new FileCachedLlm(inner, dir);
    const first = await llm.generateObject(request);
    const second = await llm.generateObject(request);
    expect(second.object).toEqual(first.object);
    expect(inner.generateObject).toHaveBeenCalledTimes(1);
  });

  it('a different prompt, model or system is a different entry', async () => {
    const llm = new FileCachedLlm(inner, dir);
    await llm.generateObject(request);
    await llm.generateObject({ ...request, prompt: 'other' });
    await llm.generateObject({ ...request, model: 'other' });
    await llm.generateObject({ ...request, system: 'other' });
    expect(inner.generateObject).toHaveBeenCalledTimes(4);
    expect(readdirSync(dir)).toHaveLength(4);
  });

  it('returns the recorded usage on a hit', async () => {
    await new FileCachedLlm(inner, dir).generateObject(request);
    const replay = await new FileCachedLlm(null, dir).generateObject(request);
    expect(replay.usage).toEqual({ inputTokens: 7, outputTokens: 3 });
  });

  it('offline miss throws LlmCacheMissError naming the record command', async () => {
    const llm = new FileCachedLlm(null, dir);
    const error = await llm.generateObject(request).catch((e) => e);
    expect(error).toBeInstanceOf(LlmCacheMissError);
    expect(error.message).toContain('pnpm eval judge');
    expect(error.message).toContain('pnpm eval run --record');
  });

  it('a recorded answer that no longer fits the schema is a miss', async () => {
    await new FileCachedLlm(inner, dir).generateObject(request);
    const [file] = readdirSync(dir);
    writeFileSync(
      join(dir, file),
      JSON.stringify({
        object: { answer: 1 },
        usage: { inputTokens: 1, outputTokens: 1 },
      }),
    );
    await expect(
      new FileCachedLlm(null, dir).generateObject(request),
    ).rejects.toBeInstanceOf(LlmCacheMissError);
    await new FileCachedLlm(inner, dir).generateObject(request);
    expect(inner.generateObject).toHaveBeenCalledTimes(2);
    await expect(
      new FileCachedLlm(null, dir).generateObject(request),
    ).resolves.toMatchObject({ object: { answer: 'yes' } });
  });

  describe('corrupt files', () => {
    const recordThenCorrupt = async (content: string) => {
      await new FileCachedLlm(inner, dir).generateObject(request);
      const [file] = readdirSync(dir);
      writeFileSync(join(dir, file), content);
      return file;
    };
    it.each([
      ['invalid JSON', '{not json'],
      ['a wrong stored shape', JSON.stringify({ answer: 'yes' })],
      [
        'a wrong usage shape',
        JSON.stringify({
          object: { answer: 'yes' },
          usage: { inputTokens: 'x' },
        }),
      ],
    ])('%s is an error naming the file, not a miss', async (_, content) => {
      const file = await recordThenCorrupt(content);
      const error = await new FileCachedLlm(inner, dir)
        .generateObject(request)
        .catch((e) => e);
      expect(error).not.toBeInstanceOf(LlmCacheMissError);
      expect(error.message).toContain(file);
      expect(error.message).toMatch(/delete/i);
      expect(inner.generateObject).toHaveBeenCalledTimes(1);
    });
  });

  describe('streamText', () => {
    it('replays recorded deltas offline', async () => {
      const first = new FileCachedLlm(inner, dir).streamText(textRequest);
      expect(await collect(first.elements)).toEqual(['Ho', 'la']);
      const replay = new FileCachedLlm(null, dir).streamText(textRequest);
      expect(await collect(replay.elements)).toEqual(['Ho', 'la']);
      expect(await replay.usage).toEqual({ inputTokens: 7, outputTokens: 3 });
      expect(inner.streamText).toHaveBeenCalledTimes(1);
    });

    it('a text cache miss offline throws LlmCacheMissError', async () => {
      const stream = new FileCachedLlm(null, dir).streamText(textRequest);
      await expect(collect(stream.elements)).rejects.toBeInstanceOf(
        LlmCacheMissError,
      );
    });
  });

  describe('streamArray', () => {
    it('streamArray replays recorded elements without calling inner', async () => {
      const first = new FileCachedLlm(inner, dir).streamArray(arrayRequest);
      expect(await collect(first.elements)).toEqual([{ id: 'a' }, { id: 'b' }]);
      const replay = new FileCachedLlm(inner, dir).streamArray(arrayRequest);
      expect(await collect(replay.elements)).toEqual([
        { id: 'a' },
        { id: 'b' },
      ]);
      expect(await replay.usage).toEqual({ inputTokens: 7, outputTokens: 3 });
      expect(inner.streamArray).toHaveBeenCalledTimes(1);
      const [file] = readdirSync(dir);
      expect(JSON.parse(readFileSync(join(dir, file), 'utf8'))).toEqual({
        model: 'm',
        schemaName: 'Item',
        elements: [{ id: 'a' }, { id: 'b' }],
        usage: { inputTokens: 7, outputTokens: 3 },
      });
    });

    it('streamArray records only a completed stream', async () => {
      inner.streamArray.mockReturnValueOnce(
        streamOf([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 2),
      );
      const broken = new FileCachedLlm(inner, dir).streamArray(arrayRequest);
      await expect(collect(broken.elements)).rejects.toThrow('stream broke');
      expect(readdirSync(dir)).toEqual([]);

      const abandoned = new FileCachedLlm(inner, dir).streamArray(arrayRequest);
      for await (const _ of abandoned.elements) break;
      expect(await abandoned.usage).toEqual({
        inputTokens: 0,
        outputTokens: 0,
      });
      expect(readdirSync(dir)).toEqual([]);
    });

    it('streamArray offline miss throws LlmCacheMissError', async () => {
      const stream = new FileCachedLlm(null, dir).streamArray(arrayRequest);
      await expect(collect(stream.elements)).rejects.toBeInstanceOf(
        LlmCacheMissError,
      );
      expect(await stream.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
    });

    it('a recorded element that fails the schema is a miss', async () => {
      await collect(
        new FileCachedLlm(inner, dir).streamArray(arrayRequest).elements,
      );
      const [file] = readdirSync(dir);
      writeFileSync(
        join(dir, file),
        JSON.stringify({
          model: 'm',
          schemaName: 'Item',
          elements: [{ id: 'a' }, { id: 1 }],
          usage: { inputTokens: 1, outputTokens: 1 },
        }),
      );
      await expect(
        collect(
          new FileCachedLlm(null, dir).streamArray(arrayRequest).elements,
        ),
      ).rejects.toBeInstanceOf(LlmCacheMissError);
    });

    it('a corrupt array record is an error naming the file, not a miss', async () => {
      await collect(
        new FileCachedLlm(inner, dir).streamArray(arrayRequest).elements,
      );
      const [file] = readdirSync(dir);
      writeFileSync(join(dir, file), JSON.stringify({ elements: 'x' }));
      const error = await collect(
        new FileCachedLlm(inner, dir).streamArray(arrayRequest).elements,
      ).catch((e) => e);
      expect(error).not.toBeInstanceOf(LlmCacheMissError);
      expect(error.message).toContain(file);
      expect(inner.streamArray).toHaveBeenCalledTimes(1);
    });
  });
});

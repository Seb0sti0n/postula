import { readMatchStream } from './match-stream';
import type { MatchEvent } from './api-types';

const enc = new TextEncoder();

function streamOf(...chunks: (string | Uint8Array)[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks)
        controller.enqueue(typeof c === 'string' ? enc.encode(c) : c);
      controller.close();
    },
  });
}

async function collect(body: ReadableStream<Uint8Array>) {
  const out: MatchEvent[] = [];
  for await (const e of readMatchStream(body)) out.push(e);
  return out;
}

describe('readMatchStream', () => {
  it('parses events split across chunks', async () => {
    const events = await collect(
      streamOf(
        '{"type":"match","id":"a","rea',
        'son":"x"}\n{"type":"done","degraded":false}\n',
      ),
    );
    expect(events).toEqual([
      { type: 'match', id: 'a', reason: 'x' },
      { type: 'done', degraded: false },
    ]);
  });

  it('parses a multibyte character split across chunks', async () => {
    const bytes = enc.encode('{"type":"match","id":"a","reason":"año"}\n');
    const cut = bytes.indexOf(0xc3) + 1; // between the two bytes of ñ
    const events = await collect(
      streamOf(bytes.slice(0, cut), bytes.slice(cut)),
    );
    expect(events).toEqual([{ type: 'match', id: 'a', reason: 'año' }]);
  });

  it('ignores blank lines', async () => {
    const events = await collect(
      streamOf('\n{"type":"done","degraded":false}\n\n\n'),
    );
    expect(events).toEqual([{ type: 'done', degraded: false }]);
  });

  it('throws on invalid JSON', async () => {
    await expect(collect(streamOf('not json\n'))).rejects.toThrow();
  });

  it('throws on an unknown event type', async () => {
    await expect(collect(streamOf('{"type":"nope"}\n'))).rejects.toThrow(
      /unknown/i,
    );
  });

  it('parses a last line without a newline and CRLF line ends', async () => {
    expect(
      await collect(
        streamOf(
          '{"type":"match","id":"a","reason":"x"}\r\n{"type":"done","degraded":false}',
        ),
      ),
    ).toEqual([
      { type: 'match', id: 'a', reason: 'x' },
      { type: 'done', degraded: false },
    ]);
  });

  it('cancels the response when the consumer stops early', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode('{"type":"done","degraded":false}\n'));
      },
      cancel() {
        cancelled = true;
      },
    });
    for await (const _ of readMatchStream(body)) break;
    expect(cancelled).toBe(true);
  });
});

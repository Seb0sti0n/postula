// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatEvent, CompanyProfile, DegradedCause } from '@/lib/api-types';
import {
  EMPTY_QUALIFICATIONS,
  type Qualifications,
} from '@/lib/qualifications';
import { ChatPanel } from './chat-panel';

const fetchMock = vi.fn();
const PLACEHOLDER = /Pregunta sobre este proceso/;
const ndjson = (events: ChatEvent[]) =>
  new Response(events.map((e) => JSON.stringify(e) + '\n').join(''));
const answer: ChatEvent[] = [
  {
    type: 'sources',
    sources: [
      { n: 1, documentName: 'pliego.pdf', page: 3, url: 'https://s.example/d' },
    ],
  },
  { type: 'delta', text: 'Piden 3 años [1].' },
  { type: 'done', degraded: false },
];

beforeEach(() => {
  fetchMock.mockReset();
  localStorage.clear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const setup = (
  props: {
    chat?: 'available' | 'no-llm';
    id?: string;
    profile?: Partial<CompanyProfile> | null;
    qualifications?: Qualifications;
  } = {},
) =>
  render(
    <ChatPanel
      processId={props.id ?? 'CO1.REQ.1'}
      clientId="00000000-0000-0000-0000-000000000000"
      profile={props.profile ?? null}
      qualifications={props.qualifications ?? EMPTY_QUALIFICATIONS}
      chat={props.chat ?? 'available'}
      hasParsed
    />,
  );

describe('ChatPanel', () => {
  it('the live region is mounted before the answer arrives', () => {
    const { container } = setup();
    const live = container.querySelector('[aria-live="polite"]');
    expect(live).not.toBeNull();
    expect(live!.textContent).toBe('');
  });

  it('only the latest answer is a live region', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(ndjson(answer)));
    const { container } = setup();
    for (const q of ['uno', 'dos'])
      await userEvent.type(screen.getByLabelText(PLACEHOLDER), `${q}{Enter}`);
    await screen.findAllByRole('link', { name: '[1]' });
    const live = container.querySelectorAll('[aria-live="polite"]');
    expect(live).toHaveLength(1);
    expect(live[0]!.textContent).toContain('[1]');
    expect(live[0]!.getAttribute('aria-busy')).toBe('false');
    expect(
      container.querySelector('section > div')!.hasAttribute('aria-live'),
    ).toBe(false);
  });

  it('streams an answer with linked citations', async () => {
    fetchMock.mockResolvedValue(ndjson(answer));
    setup();
    await userEvent.type(
      screen.getByLabelText(PLACEHOLDER),
      '¿Experiencia?{Enter}',
    );
    const link = await screen.findByRole('link', { name: '[1]' });
    expect(link.getAttribute('href')).toBe('https://s.example/d');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/processes/CO1.REQ.1/chat');
    expect(JSON.parse(init.body).messages).toEqual([
      { role: 'user', content: '¿Experiencia?' },
    ]);
  });

  it('Enter sends and Shift+Enter does not', async () => {
    fetchMock.mockResolvedValue(ndjson(answer));
    setup();
    const box = screen.getByLabelText(PLACEHOLDER);
    await userEvent.type(box, 'uno{Shift>}{Enter}{/Shift}dos');
    expect(fetchMock).not.toHaveBeenCalled();
    expect((box as HTMLTextAreaElement).value).toBe('uno\ndos');
    await userEvent.type(box, '{Enter}');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it.each<[DegradedCause, RegExp]>([
    ['no-llm', /no hay IA configurada/],
    ['budget', /límite de uso de IA de este mes/],
    ['rate-limit', /límite diario de preguntas/],
  ])('shows the disabled copy for %s', async (cause, copy) => {
    if (cause === 'no-llm') setup({ chat: 'no-llm' });
    else {
      fetchMock.mockResolvedValue(
        ndjson([{ type: 'done', degraded: true, cause }]),
      );
      setup();
      await userEvent.type(screen.getByLabelText(PLACEHOLDER), 'hola{Enter}');
    }
    expect((await screen.findByText(copy)).textContent).toMatch(copy);
    // One clear state: no question box that looks usable.
    expect(screen.queryByLabelText(PLACEHOLDER)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preguntar' })).toBeNull();
  });

  it('offers a retry after an error', async () => {
    fetchMock
      .mockResolvedValueOnce(
        ndjson([{ type: 'done', degraded: true, cause: 'error' }]),
      )
      .mockResolvedValueOnce(ndjson(answer));
    setup();
    await userEvent.type(screen.getByLabelText(PLACEHOLDER), 'hola{Enter}');
    await screen.findByText('No pudimos responder. Intenta de nuevo.');
    await userEvent.click(
      screen.getByRole('button', { name: 'Intentar de nuevo' }),
    );
    await screen.findByRole('link', { name: '[1]' });
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body).messages).toEqual([
      { role: 'user', content: 'hola' },
    ]);
  });

  it('restores the history for this process', async () => {
    fetchMock.mockResolvedValue(ndjson(answer));
    const first = setup();
    await userEvent.type(screen.getByLabelText(PLACEHOLDER), 'hola{Enter}');
    await screen.findByRole('link', { name: '[1]' });
    first.unmount();
    setup();
    expect(await screen.findByText('hola')).toBeTruthy();
    expect(screen.getByRole('link', { name: '[1]' })).toBeTruthy();
    cleanup();
    setup({ id: 'CO1.REQ.2' });
    expect(screen.queryByText('hola')).toBeNull();
  });

  it('a new question aborts the previous one', async () => {
    const signals: AbortSignal[] = [];
    fetchMock.mockImplementationOnce((_u: string, init: RequestInit) => {
      signals.push(init.signal!);
      return new Promise(() => {});
    });
    fetchMock.mockResolvedValue(ndjson(answer));
    setup();
    const box = screen.getByLabelText(PLACEHOLDER);
    await userEvent.type(box, 'uno{Enter}');
    expect(signals[0]!.aborted).toBe(false);
    // The box stays usable while answering, so a new question supersedes.
    await userEvent.type(box, 'dos{Enter}');
    expect(signals[0]!.aborted).toBe(true);
    await screen.findByRole('link', { name: '[1]' });
  });

  it('aborts on unmount', async () => {
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation((_u: string, init: RequestInit) => {
      signal = init.signal!;
      return new Promise(() => {});
    });
    const r = setup();
    await userEvent.type(screen.getByLabelText(PLACEHOLDER), 'uno{Enter}');
    r.unmount();
    expect(signal!.aborted).toBe(true);
  });

  it('omits a profile with no known categories', async () => {
    fetchMock.mockResolvedValue(ndjson(answer));
    setup({
      profile: {
        categoryIds: [],
        description: 'x',
        departments: [],
        minCop: null,
        maxCop: null,
      },
    });
    await userEvent.type(screen.getByLabelText(PLACEHOLDER), 'hola{Enter}');
    await screen.findByRole('link', { name: '[1]' });
    expect('profile' in JSON.parse(fetchMock.mock.calls[0]![1].body)).toBe(
      false,
    );
  });

  it('shows a visible label for the question box', () => {
    setup();
    const label = screen.getByText(PLACEHOLDER, { selector: 'span' });
    expect(label.className).not.toMatch(/sr-only/);
  });

  it('never writes an empty history over a stored one', async () => {
    const turns = [{ role: 'user', content: 'hola', sources: [] }];
    localStorage.setItem('postula.chat.v1.CO1.REQ.1', JSON.stringify(turns));
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    setup();
    await screen.findByText('hola');
    expect(setItem.mock.calls.filter(([, v]) => v === '[]')).toEqual([]);
    expect(
      JSON.parse(localStorage.getItem('postula.chat.v1.CO1.REQ.1')!),
    ).toEqual(turns);
    setItem.mockRestore();
  });

  describe('qualifications', () => {
    const filled = { ...EMPTY_QUALIFICATIONS, yearsExperience: 5 };
    const NUDGE =
      'Sin tu RUP, experiencia e indicadores no puedo decirte si cumples los requisitos.';
    const sentBody = async (qualifications?: Qualifications) => {
      fetchMock.mockResolvedValue(ndjson(answer));
      setup({ qualifications });
      await userEvent.type(screen.getByLabelText(PLACEHOLDER), 'hola{Enter}');
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      return JSON.parse(fetchMock.mock.calls[0][1].body as string);
    };

    it('sends filled qualifications with each question', async () => {
      expect((await sentBody(filled)).qualifications).toEqual(filled);
    });

    it('leaves out empty qualifications', async () => {
      expect(await sentBody()).not.toHaveProperty('qualifications');
    });

    it('nudges while qualifications are empty', () => {
      setup();
      expect(
        screen.getByRole('link', { name: NUDGE }).getAttribute('href'),
      ).toBe('/#mejora');
    });

    it('does not nudge when filled or when the chat is unavailable', () => {
      setup({ qualifications: filled });
      expect(screen.queryByText(NUDGE)).toBeNull();
      cleanup();
      setup({ chat: 'no-llm' });
      expect(screen.queryByText(NUDGE)).toBeNull();
    });
  });
});

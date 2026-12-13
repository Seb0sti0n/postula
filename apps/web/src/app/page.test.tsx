// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_QUALIFICATIONS } from '@/lib/qualifications';
import Home, { ResultsHeading } from './page';

const CATS = [{ id: 'c1', name: 'Aseo', description: 'Insumos de aseo' }];
const proc = (id: string) => ({
  id,
  entity: `Entidad ${id}`,
  reference: `REF-${id}`,
  description: 'x',
  department: 'Meta',
  city: null,
  modality: null,
  basePriceCop: null,
  offerDeadline: '2026-11-20T22:00:00Z',
  secopUrl: null,
});
const PROFILE = {
  categoryIds: ['c1'],
  description: '',
  departments: ['Meta'],
  minCop: null,
  maxCop: null,
};

const json = (b: unknown) => Response.json(b);
const ndjson = (...events: unknown[]) =>
  new Response(events.map((e) => JSON.stringify(e) + '\n').join(''));

type Post = { signal: AbortSignal };
let posts: Post[];
let onPost: (init: RequestInit) => Response | Promise<Response>;

beforeEach(() => {
  posts = [];
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/categories') return Promise.resolve(json(CATS));
      if (url === '/api/departments') return Promise.resolve(json(['Meta']));
      if (url === '/api/processes/open-count')
        return Promise.resolve(json({ open: 1655 }));
      posts.push({ signal: init!.signal! });
      return Promise.resolve(onPost(init!));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const store = () =>
  localStorage.setItem('postula.profile.v1', JSON.stringify(PROFILE));

describe('Home', () => {
  it('auto-searches a stored profile once the options load', async () => {
    store();
    onPost = () =>
      ndjson(
        { type: 'candidates', processes: [proc('a')] },
        { type: 'match', id: 'a', reason: 'r' },
        { type: 'done', degraded: false },
      );
    render(<Home />);
    await screen.findByText('REF-a');
    expect(posts).toHaveLength(1);
  });

  it('a new search aborts the previous one and its events never show', async () => {
    store();
    let first: ReadableStreamDefaultController<Uint8Array> | undefined;
    const enc = new TextEncoder();
    const line = (e: unknown) => enc.encode(JSON.stringify(e) + '\n');
    onPost = () => {
      if (posts.length === 1) {
        return new Response(
          new ReadableStream({
            start(c) {
              first = c;
              c.enqueue(
                line({
                  type: 'candidates',
                  processes: [proc('old'), proc('old2')],
                }),
              );
              c.enqueue(line({ type: 'match', id: 'old', reason: 'r' }));
            },
          }),
        );
      }
      return ndjson(
        { type: 'candidates', processes: [proc('new')] },
        { type: 'match', id: 'new', reason: 'r' },
        { type: 'done', degraded: false },
      );
    };
    render(<Home />);
    await screen.findByText('REF-old');
    await userEvent.click(
      screen.getByRole('button', { name: 'Editar perfil' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Ver procesos' }));
    await screen.findByText('REF-new');
    expect(posts[0]!.signal.aborted).toBe(true);
    try {
      first!.enqueue(line({ type: 'match', id: 'old2', reason: 'VIEJO' }));
    } catch {
      // The reader was cancelled, which is the point.
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('VIEJO')).toBeNull();
    expect(screen.queryByText('REF-old2')).toBeNull();
    expect(screen.queryByText('REF-old')).toBeNull();
  });

  it('a stream that ends without done shows the failure fallback', async () => {
    store();
    onPost = () => ndjson({ type: 'candidates', processes: [proc('a')] });
    render(<Home />);
    await screen.findByText('REF-a');
    await screen.findByText(/sin ordenar con IA/);
  });

  it('a stream that fails before any candidate shows the error with retry', async () => {
    store();
    onPost = () => new Response('', { status: 500 });
    render(<Home />);
    await screen.findByText('No pudimos buscar en este momento.');
  });

  it('unmounting before the options resolve makes no POST', async () => {
    store();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/categories') await gate;
        return real(url, init);
      }),
    );
    onPost = () => ndjson({ type: 'done', degraded: false });
    const { unmount } = render(<Home />);
    unmount();
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(posts).toHaveLength(0);
  });

  it('StrictMode leaves at most one search running', async () => {
    store();
    onPost = () => new Response(new ReadableStream());
    const { StrictMode } = await import('react');
    render(
      <StrictMode>
        <Home />
      </StrictMode>,
    );
    await waitFor(() => expect(posts.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 20));
    expect(posts.filter((p) => !p.signal.aborted)).toHaveLength(1);
    expect(posts).toHaveLength(1);
  });

  const NUDGE =
    'Completa tu perfil (RUP, experiencia, indicadores) para que el chat pueda decirte si cumples los requisitos.';
  const done = () =>
    ndjson(
      { type: 'candidates', processes: [proc('a')] },
      { type: 'match', id: 'a', reason: 'r' },
      { type: 'done', degraded: false },
    );

  it('the search request does not carry qualifications', async () => {
    store();
    localStorage.setItem(
      'postula.qualifications.v1',
      JSON.stringify({ ...EMPTY_QUALIFICATIONS, yearsExperience: 5 }),
    );
    let body = '';
    onPost = (init) => {
      body = init.body as string;
      return done();
    };
    render(<Home />);
    await screen.findByText('REF-a');
    expect(Object.keys(JSON.parse(body)).sort()).toEqual(
      Object.keys(PROFILE).sort(),
    );
  });

  it('nudges while qualifications are empty', async () => {
    store();
    onPost = done;
    const { unmount } = render(<Home />);
    await screen.findByText('REF-a');
    expect(screen.getByText(NUDGE)).toBeTruthy();
    unmount();
    localStorage.setItem(
      'postula.qualifications.v1',
      JSON.stringify({ ...EMPTY_QUALIFICATIONS, yearsExperience: 5 }),
    );
    render(<Home />);
    await screen.findByText('REF-a');
    expect(screen.queryByText(NUDGE)).toBeNull();
  });

  it('the results heading names the activities and the scope', async () => {
    localStorage.setItem(
      'postula.profile.v1',
      JSON.stringify({ ...PROFILE, categoryIds: ['c1', 'c2'] }),
    );
    onPost = done;
    const cats = [...CATS, { id: 'c2', name: 'Software', description: 'x' }];
    const base = fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) =>
        url === '/api/categories'
          ? Promise.resolve(json(cats))
          : base(url, init),
      ),
    );
    render(<Home />);
    await screen.findByRole('heading', {
      level: 1,
      name: 'Procesos para aseo y software',
    });
    expect(screen.getByText('En Meta, de cualquier tamaño.')).toBeTruthy();
  });

  it('the heading copes with a budget and activities that no longer exist', () => {
    render(
      <ResultsHeading
        profile={{
          ...PROFILE,
          categoryIds: ['gone'],
          minCop: 123,
          maxCop: 456,
        }}
        categories={CATS}
      />,
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Procesos abiertos',
    );
    expect(screen.getByText('En Meta, de cualquier tamaño.')).toBeTruthy();
  });

  it('degraded text and the nudge share one notice', async () => {
    store();
    onPost = () =>
      ndjson(
        { type: 'candidates', processes: [proc('a')] },
        { type: 'done', degraded: true, cause: 'budget' },
      );
    render(<Home />);
    const nudge = await screen.findByText(NUDGE);
    const degraded = await screen.findByText(/Alcanzamos el límite/);
    const box = nudge.closest('div')!;
    expect(box.contains(degraded)).toBe(true);
    expect(box.className).toContain('bg-sello-fondo');
  });

  it("shows the hero and today's count", async () => {
    render(<Home />);
    await screen.findByRole('heading', { name: '¿Qué vende tu empresa?' });
    await waitFor(() =>
      expect(screen.getByText(/Te mostramos/).textContent).toContain(
        'Hoy hay 1.655 abiertos.',
      ),
    );
  });

  it('the hero works without the count', async () => {
    const ok = fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) =>
        url === '/api/processes/open-count'
          ? Promise.reject(new Error('down'))
          : ok(url, init),
      ),
    );
    render(<Home />);
    await screen.findByRole('searchbox', {
      name: 'Busca tu actividad, hasta tres',
    });
    expect(
      screen.getByRole('heading', { name: '¿Qué vende tu empresa?' }),
    ).toBeTruthy();
    expect(screen.queryByText(/Hoy hay/)).toBeNull();
  });

  it('opening /#mejora opens the optional section', async () => {
    store();
    history.replaceState(null, '', '/#mejora');
    render(<Home />);
    await screen.findByText('Mejora tus resultados (opcional)');
    expect((document.getElementById('mejora') as HTMLDetailsElement).open).toBe(
      true,
    );
    history.replaceState(null, '', '/');
  });

  it('submitting from /#mejora clears the hash', async () => {
    store();
    onPost = done;
    history.replaceState(null, '', '/#mejora');
    render(<Home />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Ver procesos' }),
    );
    await screen.findByText('REF-a');
    expect(location.hash).toBe('');
  });
});

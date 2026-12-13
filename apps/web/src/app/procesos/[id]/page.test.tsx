// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatCop } from '@/lib/format';
import ProcessPage from './page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'CO1.REQ.10128525' }),
}));

const doc = (id: string, status: string) => ({
  id,
  name: `Pliego ${id}`,
  extension: 'pdf',
  sizeBytes: null,
  uploadedAt: null,
  url: `https://secop.example/${id}`,
  source: 'secop',
  status,
});
const detail = (...statuses: string[]) => ({
  process: {
    id: 'CO1.REQ.10128525',
    entity: 'Alcaldía de Prueba',
    reference: 'REF-1',
    description: 'x',
    department: 'Meta',
    city: 'Villavicencio',
    modality: 'Licitación pública',
    basePriceCop: 1000000,
    offerDeadline: '2026-11-20T22:00:00Z',
    secopUrl: 'https://secop.example/p',
    descriptionFull: 'Descripción completa del proceso',
    isOpen: true,
  },
  documents: statuses.map((s, i) => doc(`d${i}`, s)),
  documentsListed: true,
  chat: 'available',
});

const fetchMock = vi.fn();
const historyFetch = vi.fn();
const url = /^\/api\/processes\/CO1\.REQ\.10128525\?clientId=[0-9a-f-]{36}$/;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  fetchMock.mockReset();
  historyFetch.mockReset();
  historyFetch.mockResolvedValue(
    Response.json({ status: 'no-code', history: null }),
  );
  // The chat panel's profile lookup must not consume the detail responses queued on fetchMock.
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
    /^\/api\/(categories|departments)$/.test(input)
      ? Promise.resolve(Response.json([]))
      : input.endsWith('/history')
        ? historyFetch(input, init)
        : fetchMock(input, init),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('ProcessPage', () => {
  it('shows the process and its documents', async () => {
    fetchMock.mockResolvedValue(Response.json(detail('parsed')));
    render(<ProcessPage />);
    await screen.findByText('Descripción completa del proceso');
    expect(fetchMock.mock.calls[0]![0]).toMatch(url);
    expect(screen.getByText('Alcaldía de Prueba')).toBeTruthy();
    expect(screen.getByText('Villavicencio, Meta')).toBeTruthy();
    expect(screen.getByText('Pliego d0')).toBeTruthy();
    expect(screen.getByText('Leído')).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: 'Volver a los resultados' })
        .getAttribute('href'),
    ).toBe('/');
  });

  it('the key facts are a definition list', async () => {
    fetchMock.mockResolvedValue(Response.json(detail('parsed')));
    render(<ProcessPage />);
    const dt = await screen.findByText('Valor');
    expect(dt.tagName).toBe('DT');
    expect(dt.nextElementSibling?.textContent).toBe(formatCop(1000000));
    expect(screen.getByText('Modalidad').nextElementSibling?.textContent).toBe(
      'Licitación pública',
    );
  });

  it('the upload box comes before the document list when an upload is needed', async () => {
    fetchMock.mockResolvedValue(Response.json(detail('failed')));
    render(<ProcessPage />);
    const upload = await screen.findByLabelText('Subir PDF');
    const list = screen.getByText('Pliego d0').closest('ul')!;
    expect(
      upload.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('blocked documents show the SECOP note once, in the upload box', async () => {
    fetchMock.mockResolvedValue(Response.json(detail('blocked', 'parsed')));
    render(<ProcessPage />);
    await screen.findByLabelText('Subir PDF');
    expect(screen.getAllByText(/SECOP está bloqueando/)).toHaveLength(1);
  });

  it('the optional upload button comes after the document list', async () => {
    fetchMock.mockResolvedValue(Response.json(detail('parsed')));
    render(<ProcessPage />);
    const button = await screen.findByRole('button', { name: 'Subir un PDF' });
    const list = screen.getByText('Pliego d0').closest('ul')!;
    expect(
      list.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows the process before the history arrives', async () => {
    historyFetch.mockReturnValue(new Promise(() => {}));
    fetchMock.mockResolvedValue(Response.json(detail('parsed')));
    render(<ProcessPage />);
    await screen.findByText('Descripción completa del proceso');
    expect(screen.getByText('Cargando historial…')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Documentos' })).toBeTruthy();
    expect(screen.getByText('Pliego d0')).toBeTruthy();
  });

  it('polls while a document is pending and stops once all are settled', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(detail('pending')))
      .mockResolvedValueOnce(Response.json(detail('pending')))
      .mockResolvedValue(Response.json(detail('parsed')));
    render(<ProcessPage />);
    await screen.findByText('Leyendo…');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await tick(3000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await tick(3000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await screen.findByText('Leído');
    await tick(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('shows the not-found message for a 404', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ message: 'Proceso no encontrado' }, { status: 404 }),
    );
    render(<ProcessPage />);
    await screen.findByText('Proceso no encontrado');
    await tick(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('skipped documents are settled: no polling, upload box shown', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(Response.json(detail('failed', 'skipped'))),
    );
    render(<ProcessPage />);
    await screen.findByText('No leído (límite por proceso)');
    expect(screen.getByLabelText('Subir PDF')).toBeTruthy();
    await tick(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stops polling on unmount', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(Response.json(detail('pending'))),
    );
    const { unmount } = render(<ProcessPage />);
    await screen.findByText('Leyendo…');
    unmount();
    await tick(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a failed poll is retried', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json(detail('pending')))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue(Response.json(detail('parsed')));
    render(<ProcessPage />);
    await screen.findByText('Leyendo…');
    await tick(3000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await tick(3000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await screen.findByText('Leído');
    expect(screen.queryByText('No pudimos cargar el proceso.')).toBeNull();
  });

  it('re-uploading the same file keeps one row', async () => {
    fetchMock.mockImplementation((u: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === 'POST'
          ? Response.json(doc('d0', 'parsed'), { status: 201 })
          : Response.json(detail('parsed')),
      ),
    );
    render(<ProcessPage />);
    await screen.findByText('Pliego d0');
    await userEvent.click(screen.getByRole('button', { name: 'Subir un PDF' }));
    const file = new File(['%PDF-'], 'p.pdf', { type: 'application/pdf' });
    await userEvent.upload(screen.getByLabelText('Subir PDF'), file);
    await waitFor(() =>
      expect(fetchMock.mock.calls.some((c) => c[1]?.method === 'POST')).toBe(
        true,
      ),
    );
    await tick(10);
    expect(screen.getAllByText('Pliego d0')).toHaveLength(1);
  });
});

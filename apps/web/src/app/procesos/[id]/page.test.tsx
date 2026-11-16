// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  chat: 'available',
});

const fetchMock = vi.fn();
const url = /^\/api\/processes\/CO1\.REQ\.10128525\?clientId=[0-9a-f-]{36}$/;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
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
});

// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatCop } from '@/lib/format';
import { EntityHistory } from './entity-history';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const history = (over = {}) => ({
  since: '2025-01-01',
  contracts: 111,
  pymeContracts: 92,
  medianCop: 27000000,
  topWinners: [
    { name: 'TRAESCAR SAS', isPyme: true, contracts: 5, totalCop: 150000000 },
    { name: 'Otra Ltda', isPyme: false, contracts: 1, totalCop: 9000000 },
  ],
  ...over,
});
const reply = (status: string, h: unknown) =>
  fetchMock.mockResolvedValue(Response.json({ status, history: h }));
const setup = () =>
  render(<EntityHistory processId="CO1.REQ.1" entity="Alcaldía de Prueba" />);

describe('EntityHistory', () => {
  it('renders two winners with the same name and different pyme flag', async () => {
    reply(
      'ok',
      history({
        topWinners: [
          { name: 'DUP SAS', isPyme: true, contracts: 2, totalCop: 2000000 },
          { name: 'DUP SAS', isPyme: false, contracts: 1, totalCop: 1000000 },
        ],
      }),
    );
    setup();
    const rows = await screen.findAllByText(/^DUP SAS/);
    expect(rows.map((r) => r.textContent)).toEqual(['DUP SAS pyme', 'DUP SAS']);
  });

  it('shows the summary and the top winners', async () => {
    reply('ok', history());
    setup();
    await screen.findByText(
      `Desde enero de 2025 firmó 111 contratos por convocatoria abierta; 92 fueron con pymes. Valor típico: ${formatCop(27000000).replace(/\s/g, ' ')}.`,
    );
    expect(
      screen.getByRole('heading', { name: 'Historial de Alcaldía de Prueba' }),
    ).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Quién gana más seguido' });
    expect(
      screen
        .getAllByRole('columnheader')
        .map((h) => [h.textContent, h.getAttribute('scope')]),
    ).toEqual([
      ['Empresa', 'col'],
      ['Contratos', 'col'],
      ['Total', 'col'],
    ]);
    const [first, second] = within(table).getAllByRole('row').slice(1);
    expect(
      within(first!)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(['TRAESCAR SAS pyme', '5', formatCop(150000000)]);
    expect(within(first!).getByText('pyme')).toBeTruthy();
    expect(within(second!).queryByText('pyme')).toBeNull();
    expect(fetchMock.mock.calls[0]![0]).toBe(
      '/api/processes/CO1.REQ.1/history',
    );
  });

  it('says when the entity has no contracts', async () => {
    reply(
      'ok',
      history({
        contracts: 0,
        pymeContracts: 0,
        medianCop: null,
        topWinners: [],
      }),
    );
    setup();
    await screen.findByText(
      'Esta entidad no tiene contratos por convocatoria abierta desde 2025.',
    );
  });

  it('says when the history could not be checked', async () => {
    const text = 'No pudimos consultar el historial de esta entidad por ahora.';
    reply('unavailable', null);
    setup();
    await screen.findByText(text);
    cleanup();
    fetchMock.mockRejectedValue(new Error('network'));
    setup();
    await screen.findByText(text);
  });

  it('renders nothing without an entity code', async () => {
    reply('no-code', null);
    const { container } = setup();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toBe('');
  });

  it('announces loading politely', () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    setup();
    const el = screen.getByText('Cargando historial…');
    expect(el.closest('[aria-live="polite"]')).toBeTruthy();
  });

  it('uses the singular for one contract', async () => {
    reply(
      'ok',
      history({
        contracts: 1,
        pymeContracts: 1,
        medianCop: null,
        topWinners: [],
      }),
    );
    setup();
    await screen.findByText(
      'Desde enero de 2025 firmó 1 contrato por convocatoria abierta; 1 fue con una pyme.',
    );
  });

  it('aborts the request on unmount', () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    const { unmount } = setup();
    const signal = fetchMock.mock.calls[0]![1].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
  });
});

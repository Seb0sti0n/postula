// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ProcessView } from '@/lib/api-types';
import { initialMatchState, type MatchState } from '@/lib/match-state';
import { MatchList } from './match-list';

const view = (over: Partial<ProcessView> = {}): ProcessView => ({
  id: 'p1',
  entity: 'Alcaldía de Prueba',
  reference: 'LP-001-2026',
  description: 'Suministro de insumos de aseo',
  department: 'Meta',
  city: 'Villavicencio',
  modality: 'Licitación pública',
  basePriceCop: 1_000_000,
  offerDeadline: '2026-11-20T22:00:00Z',
  secopUrl: 'https://secop.example/p1',
  ...over,
});
const state = (over: Partial<MatchState>): MatchState => ({
  ...initialMatchState,
  ...over,
});

describe('MatchList', () => {
  it('shows the ranking status while matches stream', () => {
    render(
      <MatchList state={state({ status: 'ranking' })} onRetry={vi.fn()} />,
    );
    expect(screen.getByText('Ordenando con IA…')).toBeTruthy();
  });

  it('renders a reason under its process', () => {
    render(
      <MatchList
        state={state({
          status: 'done',
          shown: [{ process: view(), reason: 'Encaja con tu actividad' }],
        })}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByText('LP-001-2026')).toBeTruthy();
    expect(screen.getByText('Encaja con tu actividad')).toBeTruthy();
  });

  it('shows the budget notice for a budget-degraded result', () => {
    render(
      <MatchList
        state={state({
          status: 'done',
          degraded: 'budget',
          shown: [{ process: view(), reason: null }],
        })}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByText(/Alcanzamos el límite de uso de IA/)).toBeTruthy();
  });

  it('shows the empty message', () => {
    render(<MatchList state={state({ status: 'done' })} onRetry={vi.fn()} />);
    expect(screen.getByText(/No encontramos procesos abiertos/)).toBeTruthy();
  });

  it('shows retry on an error with nothing shown', async () => {
    const onRetry = vi.fn();
    render(<MatchList state={state({ status: 'error' })} onRetry={onRetry} />);
    expect(screen.getByText('No pudimos buscar en este momento.')).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Intentar de nuevo' }),
    );
    expect(onRetry).toHaveBeenCalled();
  });

  it('the SECOP link opens in a new tab with noopener', () => {
    render(
      <MatchList
        state={state({
          status: 'done',
          shown: [{ process: view(), reason: null }],
        })}
        onRetry={vi.fn()}
      />,
    );
    const link = screen.getByRole('link', { name: /Ver en SECOP/ });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('the title is the one link to the process page', () => {
    render(
      <MatchList
        state={state({
          status: 'done',
          shown: [{ process: view(), reason: null }],
        })}
        onRetry={vi.fn()}
      />,
    );
    const links = screen
      .getAllByRole('link')
      .filter((a) => a.getAttribute('href')?.startsWith('/procesos/'));
    expect(links).toHaveLength(1);
    expect(links[0]!.textContent).toBe('LP-001-2026');
    expect(links[0]!.closest('h2')).toBeTruthy();
  });

  it('each card shows the deadline stamp and the value', () => {
    render(
      <MatchList
        state={state({
          status: 'done',
          shown: [{ process: view(), reason: null }],
        })}
        onRetry={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('img', { name: /^Cerró el|^Cierra el/ }),
    ).toBeTruthy();
    expect(screen.getByText(/1\.000\.000/)).toBeTruthy();
  });

  it('shows no link when secopUrl is null', () => {
    render(
      <MatchList
        state={state({
          status: 'done',
          shown: [{ process: view({ secopUrl: null }), reason: null }],
        })}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.queryByRole('link', { name: 'Ver en SECOP' })).toBeNull();
  });

  it.each([
    [
      'no-llm',
      'Mostramos los resultados sin ordenar con IA, así que pueden ser menos precisos por ahora.',
    ],
    [
      'error',
      'Mostramos los resultados sin ordenar con IA, así que pueden ser menos precisos por ahora.',
    ],
    [
      'budget',
      'Alcanzamos el límite de uso de IA de este mes; los resultados no están ordenados con IA y pueden ser menos precisos.',
    ],
    [
      'rate-limit',
      'Se alcanzó el límite diario de búsquedas con IA desde tu conexión; esta búsqueda no se ordenó con IA y puede ser menos precisa.',
    ],
  ] as const)('shows the exact %s notice', (cause, copy) => {
    render(
      <MatchList
        state={state({ status: 'done', degraded: cause })}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByText(copy)).toBeTruthy();
  });

  it('says the AI ranking was interrupted when matches were already shown', () => {
    render(
      <MatchList
        state={state({
          status: 'done',
          degraded: 'error',
          shown: [{ process: view(), reason: 'Encaja con tu actividad' }],
        })}
        onRetry={vi.fn()}
      />,
    );
    expect(
      screen.getByText(
        'La clasificación con IA se interrumpió; mostramos primero los procesos que alcanzó a revisar y luego el resto sin ordenar.',
      ),
    ).toBeTruthy();
  });

  it('keeps the generic error notice when no reasons were shown', () => {
    render(
      <MatchList
        state={state({
          status: 'done',
          degraded: 'error',
          shown: [{ process: view(), reason: null }],
        })}
        onRetry={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/pueden ser menos precisos por ahora/),
    ).toBeTruthy();
  });

  it('announces status, notice, error and empty text in a polite live region', () => {
    render(
      <MatchList
        state={state({ status: 'done', degraded: 'budget' })}
        onRetry={vi.fn()}
      />,
    );
    const region = document.querySelector('[aria-live="polite"]')!;
    expect(region.textContent).toContain('Alcanzamos el límite');
    expect(region.textContent).toContain('No encontramos procesos abiertos');
  });

  it('keeps the live region mounted for status text', () => {
    render(
      <MatchList state={state({ status: 'ranking' })} onRetry={vi.fn()} />,
    );
    expect(
      document.querySelector('[aria-live="polite"]')!.textContent,
    ).toContain('Ordenando con IA…');
  });

  it('renders results as an ordered list with h2 titles', () => {
    render(
      <MatchList
        state={state({
          status: 'done',
          shown: [
            { process: view(), reason: null },
            { process: view({ id: 'p2', reference: 'LP-002' }), reason: null },
          ],
        })}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByRole('list').tagName).toBe('OL');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2);
  });
});

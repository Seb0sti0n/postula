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
    expect(screen.queryByRole('link')).toBeNull();
  });
});

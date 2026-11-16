import { describe, expect, it } from 'vitest';
import { formatCop, formatDeadline, formatRelative } from './format';

const norm = (s: string) => s.replace(/[\s  ]/g, ' ');

describe('format', () => {
  it('formats COP without decimals', () => {
    expect(norm(formatCop(1_500_000))).toBe('$ 1.500.000');
  });

  it('null price says Sin presupuesto publicado', () => {
    expect(formatCop(null)).toBe('Sin presupuesto publicado');
  });

  it('formats the deadline in Bogota time', () => {
    // The exact output depends on the ICU version bundled with Node.
    expect(norm(formatDeadline('2026-11-20T22:00:00Z'))).toBe(
      '20 de nov de 2026, 5:00 p. m.',
    );
  });

  it('relative days: hoy, mañana, en 3 días', () => {
    const now = new Date('2026-11-16T15:00:00Z');
    expect(formatRelative('2026-11-16T22:00:00Z', now)).toBe('hoy');
    expect(formatRelative('2026-11-17T22:00:00Z', now)).toBe('mañana');
    expect(formatRelative('2026-11-19T22:00:00Z', now)).toBe('en 3 días');
  });

  it('counts Bogota calendar days, not 24-hour spans', () => {
    // 23:00 Bogota on the 16th vs 01:00 Bogota on the 17th: two hours apart, next day.
    const now = new Date('2026-11-17T04:00:00Z');
    expect(formatRelative('2026-11-17T06:00:00Z', now)).toBe('mañana');
    // 00:00 Bogota today vs 23:30 Bogota today: same day.
    expect(
      formatRelative('2026-11-18T04:30:00Z', new Date('2026-11-17T05:00:00Z')),
    ).toBe('hoy');
  });

  it('says cerrado for a deadline on an earlier day', () => {
    const now = new Date('2026-11-16T15:00:00Z');
    expect(formatRelative('2026-11-15T22:00:00Z', now)).toBe('cerrado');
  });
});

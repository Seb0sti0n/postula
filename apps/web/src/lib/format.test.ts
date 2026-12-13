import { describe, expect, it } from 'vitest';
import {
  formatCop,
  formatDeadline,
  formatRelative,
  calmCaps,
  processTitle,
} from './format';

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

describe('calmCaps leading characters', () => {
  it('capitalizes the first letter even after digits, quotes or opening marks', () => {
    expect(calmCaps('2 BOLSAS DE ASEO')).toBe('2 Bolsas de aseo');
    expect(calmCaps('"SUMINISTRO DE ASEO"')).toBe('"Suministro de aseo"');
    expect(calmCaps('¿QUÉ NECESITA?')).toBe('¿Qué necesita?');
  });
});

describe('processTitle', () => {
  const p = (
    reference: string | null,
    description = 'Descripción completa',
  ) => ({
    reference,
    description,
  });

  it('uses the reference when SECOP sent it whole', () => {
    expect(processTitle(p('Aseo y Cafetería'))).toBe('Aseo y Cafetería');
  });

  it('uses the description when the reference is missing or cut at 200 characters', () => {
    expect(processTitle(p(null))).toBe('Descripción completa');
    expect(processTitle(p('X'.repeat(200)))).toBe('Descripción completa');
  });

  it('turns an all-caps title into sentence case, keeping short acronyms', () => {
    expect(
      processTitle(p('PRESTACIÓN DEL SERVICIO DE ASEO PARA EL ICBF Y LA ESE')),
    ).toBe('Prestación del servicio de aseo para el ICBF y la ESE');
  });

  it('never returns an empty title when a cut reference is all there is', () => {
    expect(processTitle(p('x'.repeat(200), ''))).toBe('x'.repeat(200));
  });

  it('lowercases common short Spanish words', () => {
    expect(
      processTitle(
        p('INSTALACIONES DONDE SE PRESTAN SERVICIOS DE SALUD Y NO HAY RED'),
      ),
    ).toBe('Instalaciones donde se prestan servicios de salud y no hay red');
  });

  it('leaves mixed-case titles alone', () => {
    expect(processTitle(p('Suministro de ACPM para la UAESP'))).toBe(
      'Suministro de ACPM para la UAESP',
    );
  });
});

describe('calmCaps', () => {
  it('sentence-cases every sentence of an all-caps paragraph', () => {
    expect(
      calmCaps('SE REQUIERE ASEO PARA EL ICBF. ENTREGA EN BOGOTÁ! TODO EL AÑO'),
    ).toBe('Se requiere aseo para el ICBF. Entrega en bogotá! Todo el año');
  });

  it('leaves mixed-case text alone', () => {
    expect(calmCaps('Aseo para el ICBF')).toBe('Aseo para el ICBF');
  });
});

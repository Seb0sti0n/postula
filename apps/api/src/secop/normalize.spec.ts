import { rawProcess } from '../../test/fixtures/index.js';
import {
  bogotaNowFloating,
  contentKey,
  normalizeProcess,
  normalizeText,
  parseBogota,
} from './normalize.js';

describe('Bogota time', () => {
  it('parses deadline as Bogota time', () => {
    expect(parseBogota('2026-11-13T00:00:00.000').toISOString()).toBe(
      '2026-11-13T05:00:00.000Z',
    );
  });

  it('bogotaNowFloating converts from UTC', () => {
    expect(bogotaNowFloating(new Date('2026-11-13T03:00:00Z'))).toBe(
      '2026-11-12T22:00:00',
    );
  });
});

describe('normalizeText', () => {
  it('normalizeText strips accents and case', () => {
    expect(normalizeText('  Contratación   DIRECTA ')).toBe(
      'contratacion directa',
    );
  });
});

describe('normalizeProcess', () => {
  it('maps every field of a complete row', () => {
    const raw = rawProcess('CO1.REQ.5852978');

    expect(normalizeProcess(raw)).toEqual({
      id: 'CO1.REQ.5852978',
      portfolioId: 'CO1.BDOS.5652938',
      contentKey: expect.stringMatching(/^[0-9a-f]{40}$/),
      entity: 'BIBLIOTECA PUBLICA PILOTO DE MEDELLIN PARA AMERICA LATINA',
      entityCode: null,
      department: 'Antioquia',
      city: 'Medellín',
      reference: raw.nombre_del_procedimiento,
      description: raw.descripci_n_del_procedimiento,
      modality: 'Selección Abreviada de Menor Cuantía',
      basePriceCop: 81539243,
      offerDeadline: new Date('2024-03-12T14:00:00.000Z'),
      secopUrl:
        'https://community.secop.gov.co/Public/Tendering/OpportunityDetail/Index?noticeUID=CO1.NTC.5744045',
      unspscCode: 'V1.77101500',
    });
  });

  it('maps the entity code', () => {
    const raw = {
      ...rawProcess('CO1.REQ.5852978'),
      codigo_entidad: '704258987',
    };

    expect(normalizeProcess(raw)?.entityCode).toBe('704258987');
  });

  it('a missing entity code is null', () => {
    expect(
      normalizeProcess(rawProcess('CO1.REQ.5852978'))?.entityCode,
    ).toBeNull();
  });

  it('skips rows without id or description', () => {
    const { id_del_proceso: _id, ...withoutId } = rawProcess('CO1.REQ.5852978');

    expect(normalizeProcess(withoutId)).toBeNull();
    // CO1.REQ.5893388 has a blank description.
    expect(normalizeProcess(rawProcess('CO1.REQ.5893388'))).toBeNull();
  });

  it.each(['entidad', 'modalidad_de_contratacion', 'fecha_de_recepcion_de'])(
    'skips rows without %s',
    (field) => {
      const raw = { ...rawProcess('CO1.REQ.5852978'), [field]: undefined };

      expect(normalizeProcess(raw)).toBeNull();
    },
  );

  it('skips rows whose deadline is not a timestamp', () => {
    const raw = {
      ...rawProcess('CO1.REQ.5852978'),
      fecha_de_recepcion_de: 'pronto',
    };

    expect(normalizeProcess(raw)).toBeNull();
  });

  it('handles missing optional fields', () => {
    const noPrice = normalizeProcess(rawProcess('CO1.REQ.5891839'));
    const zeroPrice = normalizeProcess(rawProcess('CO1.REQ.343221'));
    const noUrl = normalizeProcess(rawProcess('CO1.REQ.5892740'));
    const unspecified = normalizeProcess(rawProcess('CO1.REQ.5892290'));

    expect(noPrice?.basePriceCop).toBeNull();
    expect(zeroPrice?.basePriceCop).toBeNull();
    expect(noUrl?.secopUrl).toBeNull();
    expect(unspecified?.unspscCode).toBeNull();
    for (const row of [noPrice, zeroPrice, noUrl, unspecified]) {
      expect(row).not.toBeNull();
    }
  });

  it('treats a price too large to store as missing', () => {
    const raw = {
      ...rawProcess('CO1.REQ.5852978'),
      precio_base: '10000000000000000000',
    };

    expect(normalizeProcess(raw)?.basePriceCop).toBeNull();
  });

  it('removes NUL characters, which Postgres text cannot hold', () => {
    const raw = {
      ...rawProcess('CO1.REQ.5852978'),
      descripci_n_del_procedimiento: 'Compra\u0000 de sillas',
    };

    expect(normalizeProcess(raw)?.description).toBe('Compra de sillas');
  });

  it('stores the "No Definido" placeholder as missing', () => {
    const row = normalizeProcess(rawProcess('CO1.REQ.5874644'));

    expect(row).not.toBeNull();
    expect(row?.city).toBeNull();
  });

  it('reads urlproceso given as a plain string', () => {
    const raw = {
      ...rawProcess('CO1.REQ.5852978'),
      urlproceso: 'https://example.test/x',
    };

    expect(normalizeProcess(raw)?.secopUrl).toBe('https://example.test/x');
  });

  it('same content under different ids shares contentKey', () => {
    const a = normalizeProcess(rawProcess('CO1.REQ.5852978'));
    const b = normalizeProcess(rawProcess('CO1.REQ.5852979'));

    expect(a?.id).toBe('CO1.REQ.5852978');
    expect(b?.id).toBe('CO1.REQ.5852979');
    expect(a?.contentKey).toBe(b?.contentKey);
  });
});

describe('contentKey', () => {
  const deadline = new Date('2026-11-20T15:00:00Z');

  it('ignores case, accents and spacing', () => {
    expect(contentKey('Alcaldía de Tunja', 'Compra  de sillas', deadline)).toBe(
      contentKey('ALCALDIA DE TUNJA', ' compra de sillas ', deadline),
    );
  });

  it('changes when the deadline changes', () => {
    expect(contentKey('a', 'b', deadline)).not.toBe(
      contentKey('a', 'b', new Date('2026-11-21T15:00:00Z')),
    );
  });
});

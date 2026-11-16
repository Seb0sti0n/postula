import type { ProcessRecord } from '../processes/processes.repository.js';
import { toView } from './match-events.js';

describe('toView', () => {
  it('cuts the description to 300 characters and sends the deadline as ISO', () => {
    const view = toView({
      id: 'p1',
      entity: 'Alcaldía',
      reference: null,
      description: 'ñ'.repeat(301),
      department: null,
      city: null,
      modality: null,
      basePriceCop: 1000,
      offerDeadline: new Date('2026-11-20T15:00:00Z'),
      secopUrl: null,
    } as unknown as ProcessRecord);
    expect(view.description).toBe('ñ'.repeat(300));
    expect(view.offerDeadline).toBe('2026-11-20T15:00:00.000Z');
    expect(view).not.toHaveProperty('contentKey');
  });
});

import type { Llm, LlmRequest } from '../llm/llm.js';
import { expandTerms } from './expand.js';
import type { CompanyProfile } from './profile.js';

const profile: CompanyProfile = {
  categoryIds: ['desarrollo-software'],
  description: 'hacemos zorgblat a la medida',
  departments: [],
  minCop: null,
  maxCop: null,
};

function fakeLlm(terms: string[]) {
  const calls: LlmRequest<unknown>[] = [];
  const llm: Llm = {
    streamText() {
      throw new Error('expansion does not stream');
    },
    streamArray() {
      throw new Error('expansion does not stream');
    },
    async generateObject(request) {
      calls.push(request as LlmRequest<unknown>);
      return {
        object: { terms } as never,
        usage: { inputTokens: 0, outputTokens: 0 },
      };
    },
  };
  return { llm, calls };
}

describe('expandTerms', () => {
  it('returns cleaned, distinct phrases', async () => {
    const { llm, calls } = fakeLlm([
      '  Desarrollo de Software ',
      'desarrollo de software',
      '',
      'x'.repeat(61),
      'Aplicación Móvil',
    ]);
    const out = await expandTerms(llm, 'm', profile);
    expect(out).toEqual(['desarrollo de software', 'aplicación móvil']);
    expect(calls).toHaveLength(1);
    expect(calls[0].model).toBe('m');
    expect(calls[0].prompt).toContain('zorgblat');
  });

  it('keeps at most 12', async () => {
    const { llm } = fakeLlm(
      Array.from({ length: 20 }, (_, i) => `término ${i}`),
    );
    expect(await expandTerms(llm, 'm', profile)).toHaveLength(12);
  });

  it('makes no call for an empty description', async () => {
    const { llm, calls } = fakeLlm(['algo']);
    expect(
      await expandTerms(llm, 'm', { ...profile, description: '  ' }),
    ).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

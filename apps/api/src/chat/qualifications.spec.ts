import { qualificationsSchema, qualificationsText } from './qualifications.js';
import { empty } from './qualifications.fixture.js';

const full = {
  rupRegistered: true,
  rupCodes: ['43211500'],
  yearsExperience: 5,
  pastContracts: 'Suministro de equipos',
  assetsCop: 500000000,
  liquidityRatio: 1.8,
  debtRatio: 45,
  teamSize: 12,
  certifications: 'ISO 9001',
};

describe('qualificationsSchema', () => {
  it('accepts a full set', () => {
    expect(qualificationsSchema.safeParse(full).success).toBe(true);
  });

  it('accepts an empty set', () => {
    expect(qualificationsSchema.safeParse(empty).success).toBe(true);
  });

  it('rejects a code that is not 6 or 8 digits', () => {
    for (const code of ['4321', '4321150'])
      expect(
        qualificationsSchema.safeParse({ ...empty, rupCodes: [code] }).success,
      ).toBe(false);
  });

  it('accepts a 6-digit RUP class', () => {
    expect(
      qualificationsSchema.safeParse({ ...empty, rupCodes: ['432115'] })
        .success,
    ).toBe(true);
  });

  it('rejects repeated codes', () => {
    expect(
      qualificationsSchema.safeParse({
        ...empty,
        rupCodes: ['43211500', '43211500'],
      }).success,
    ).toBe(false);
  });

  it('rejects more than 20 codes', () => {
    const rupCodes = Array.from({ length: 21 }, (_, i) => `4321${1000 + i}`);
    expect(qualificationsSchema.safeParse({ ...empty, rupCodes }).success).toBe(
      false,
    );
  });

  it('rejects negative experience', () => {
    expect(
      qualificationsSchema.safeParse({ ...empty, yearsExperience: -1 }).success,
    ).toBe(false);
  });
});

describe('qualificationsText', () => {
  it('lists only the filled fields', () => {
    const text = qualificationsText({
      ...empty,
      rupRegistered: true,
      rupCodes: ['43211500'],
      yearsExperience: 5,
      debtRatio: 45,
    })!;
    expect(text).toContain('RUP registered: yes');
    expect(text).toContain('43211500');
    expect(text).toContain('5 years');
    expect(text).toContain('45%');
    expect(text).not.toContain('Liquidity');
  });

  it('empty qualifications have no text', () => {
    expect(qualificationsText(empty)).toBeNull();
  });
});

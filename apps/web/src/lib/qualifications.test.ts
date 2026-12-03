// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  EMPTY_QUALIFICATIONS,
  hasQualifications,
  loadQualifications,
  parseCodes,
  saveQualifications,
  type Qualifications,
} from './qualifications';

const FULL: Qualifications = {
  rupRegistered: true,
  rupCodes: ['43211500', '81111500'],
  yearsExperience: 5,
  pastContracts: 'Alcaldía de Neiva, 2023',
  assetsCop: 300_000_000,
  liquidityRatio: 1.8,
  debtRatio: 45,
  teamSize: 12,
  certifications: 'ISO 9001',
};

beforeEach(() => localStorage.clear());

describe('qualifications storage', () => {
  it('round-trips a full set', () => {
    saveQualifications(FULL);
    expect(loadQualifications()).toEqual(FULL);
  });

  it('a browser with no saved qualifications gets empty ones', () => {
    expect(loadQualifications()).toEqual(EMPTY_QUALIFICATIONS);
  });

  it('drops invalid saved values', () => {
    localStorage.setItem(
      'postula.qualifications.v1',
      JSON.stringify({
        ...FULL,
        rupRegistered: 'yes',
        rupCodes: ['43211500', 'abc', '43211500', 7, '1234567'],
        yearsExperience: -3,
        pastContracts: 42,
        assetsCop: 'mucho',
        liquidityRatio: -1,
        debtRatio: 5000,
        teamSize: 1.5,
        certifications: 'x'.repeat(900),
      }),
    );
    expect(loadQualifications()).toEqual({
      ...EMPTY_QUALIFICATIONS,
      rupCodes: ['43211500'],
      certifications: 'x'.repeat(500),
    });
  });

  it('hasQualifications is false for the empty set and true when one field is filled', () => {
    expect(hasQualifications(EMPTY_QUALIFICATIONS)).toBe(false);
    expect(
      hasQualifications({ ...EMPTY_QUALIFICATIONS, rupRegistered: false }),
    ).toBe(true);
    expect(hasQualifications({ ...EMPTY_QUALIFICATIONS, teamSize: 0 })).toBe(
      true,
    );
  });

  it('hasQualifications treats whitespace-only text as empty', () => {
    expect(
      hasQualifications({ ...EMPTY_QUALIFICATIONS, pastContracts: '  ' }),
    ).toBe(false);
  });

  it('parseCodes accepts 6 and 8 digits and reports what it ignores', () => {
    expect(parseCodes('432115, 43211500 1234567 abc 432115 4321')).toEqual({
      codes: ['432115', '43211500'],
      ignored: ['1234567', 'abc', '432115', '4321'],
    });
  });

  it('parseCodes ignores codes past 20', () => {
    const text = Array.from({ length: 21 }, (_, i) => 432115 + i).join(' ');
    const { codes, ignored } = parseCodes(text);
    expect(codes).toHaveLength(20);
    expect(ignored).toEqual(['432135']);
  });
});

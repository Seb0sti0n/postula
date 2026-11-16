import type { Qrels } from './judge.js';

export const REVIEW_SEED = 20261115;
const PER_KIND = 20;

export type ReviewPair = {
  profileId: string;
  processId: string;
  relevant: boolean;
};

/** mulberry32: small deterministic PRNG returning floats in [0, 1). */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 20 pairs judged relevant and 20 not, picked and shuffled with a fixed seed. */
export function sampleForReview(
  profileIds: string[],
  qrels: Qrels,
): { pairs: ReviewPair[]; short: string[] } {
  const all = profileIds.flatMap((profileId) =>
    Object.keys(qrels[profileId] ?? {})
      .sort()
      .map((processId) => ({
        profileId,
        processId,
        relevant: qrels[profileId][processId].relevant,
      })),
  );
  const random = prng(REVIEW_SEED);
  const short: string[] = [];
  const pick = (relevant: boolean, label: string) => {
    const kind = all.filter((p) => p.relevant === relevant);
    if (kind.length < PER_KIND) short.push(`only ${kind.length} ${label}`);
    return shuffle(kind, random).slice(0, PER_KIND);
  };
  const picked = [
    ...pick(true, 'judged relevant'),
    ...pick(false, 'judged not relevant'),
  ];
  return { pairs: shuffle(picked, random), short };
}

/** CSV with every field quoted, CRLF and a BOM so spreadsheet tools read it as UTF-8. */
export function toCsv(rows: string[][]): string {
  const field = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return '﻿' + rows.map((r) => r.map(field).join(',') + '\r\n').join('');
}

/** Parses RFC 4180 CSV (quoted fields may hold commas, quotes and newlines). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) rows.push([...row, field]);
  return rows;
}

const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * Compares the owner's `owner_relevant` answers with the judge. `rows` is the parsed
 * sheet with its header; each expected row's `key` must match the row's leading cells,
 * so a sheet that was sorted or edited is refused instead of scored against the wrong pairs.
 */
export function scoreReview(
  rows: string[][],
  expected: { relevant: boolean; key: string[] }[],
): { rows: number; agreed: number; agreement: number } {
  const [header, ...data] = rows.filter((r) => r.some((c) => c.trim() !== ''));
  const column = header?.indexOf('owner_relevant') ?? -1;
  if (column < 0) throw new Error('The sheet has no owner_relevant column');
  if (data.length !== expected.length) {
    throw new Error(
      `The sheet has ${data.length} rows; expected ${expected.length} rows`,
    );
  }
  let agreed = 0;
  data.forEach((row, i) => {
    const line = i + 2; // spreadsheet row number, after the header
    const { key, relevant } = expected[i];
    if (key.some((cell, k) => normalize(cell) !== normalize(row[k] ?? ''))) {
      throw new Error(
        `Row ${line} is not the pair that was sampled; do not sort, add or remove rows`,
      );
    }
    const answer = (row[column] ?? '').trim().toLowerCase();
    if (answer !== 'si' && answer !== 'sí' && answer !== 'no') {
      throw new Error(
        `Row ${line}: owner_relevant must be si or no, got "${row[column] ?? ''}"`,
      );
    }
    if ((answer !== 'no') === relevant) agreed++;
  });
  return { rows: data.length, agreed, agreement: agreed / data.length };
}

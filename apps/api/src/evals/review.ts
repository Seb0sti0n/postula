import { getCategory } from '../categories/categories.js';
import type { EvalProfile, Qrels } from './judge.js';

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
  return '\uFEFF' + rows.map((r) => r.map(field).join(',') + '\r\n').join('');
}

/** The first `,` or `;` outside quotes on the header line; a Spanish-locale Excel saves with `;`. */
function delimiterOf(src: string): ',' | ';' {
  let quoted = false;
  for (const c of src) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === ',' || c === ';')) return c;
    else if (!quoted && (c === '\n' || c === '\r')) break;
  }
  return ',';
}

/** Parses RFC 4180 CSV (quoted fields may hold delimiters, quotes and newlines), `,` or `;` separated. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  const delimiter = delimiterOf(src);
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) {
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

const ANSWER = 'owner_relevant';
const pairId = (p: { profileId: string; processId: string }) =>
  `${p.profileId}/${p.processId}`;
/** Excel runs a cell starting with these as a formula; a leading ' makes it text. */
const asText = (v: string) => (/^[=+\-@]/.test(v) ? `'${v}` : v);

/** The owner's sheet: header plus one row per pair. `pair` identifies the row; the verdict is not in it. */
export function reviewSheet(
  pairs: ReviewPair[],
  profiles: Map<string, EvalProfile>,
  processes: Map<string, { entity: string; description: string }>,
): string[][] {
  const header = [
    'pair',
    'empresa',
    'qué vende',
    'entidad',
    'descripción del proceso',
    ANSWER,
  ];
  const rows = pairs.map((pair) => {
    const profile = profiles.get(pair.profileId)!;
    const process = processes.get(pair.processId)!;
    const names = profile.categoryIds.map((id) => getCategory(id).name);
    const sells = [names.join('; '), profile.description.trim()]
      .filter(Boolean)
      .join('. ');
    const cells = [profile.name, sells, process.entity, process.description];
    return [pairId(pair), ...cells.map(asText), ''];
  });
  return [header, ...rows];
}

/** True when any owner_relevant cell below the header is filled in. */
export function hasOwnerAnswers(rows: string[][]): boolean {
  const [header, ...data] = rows;
  const column = header?.indexOf(ANSWER) ?? -1;
  return column >= 0 && data.some((r) => (r[column] ?? '').trim() !== '');
}

/**
 * Compares the owner's `owner_relevant` answers with the judge. `rows` is the parsed
 * sheet with its header; rows are matched by their `pair` cell, so sorting is fine,
 * and every sampled pair must appear exactly once.
 */
export function scoreReview(
  rows: string[][],
  expected: ReviewPair[],
): { rows: number; agreed: number; agreement: number } {
  const [header = [], ...data] = rows.filter((r) =>
    r.some((c) => c.trim() !== ''),
  );
  const pairColumn = header.indexOf('pair');
  const column = header.indexOf(ANSWER);
  if (pairColumn < 0 || column < 0) {
    throw new Error(
      `The sheet has no pair or ${ANSWER} column; save it as "CSV UTF-8 (comma or semicolon)" and keep the header row`,
    );
  }
  const verdicts = new Map(expected.map((p) => [pairId(p), p.relevant]));
  const seen = new Set<string>();
  let agreed = 0;
  data.forEach((row, i) => {
    const line = i + 2; // spreadsheet row number, after the header
    const pair = (row[pairColumn] ?? '').trim().replace(/^'/, '');
    if (!verdicts.has(pair) || seen.has(pair)) {
      throw new Error(
        `Row ${line}: pair "${pair}" is ${seen.has(pair) ? 'repeated' : 'not in the sample'}`,
      );
    }
    seen.add(pair);
    const answer = (row[column] ?? '').trim().toLowerCase();
    if (answer !== 'si' && answer !== 'sí' && answer !== 'no') {
      throw new Error(
        `Row ${line}: ${ANSWER} must be si or no, got "${row[column] ?? ''}"`,
      );
    }
    if ((answer !== 'no') === verdicts.get(pair)) agreed++;
  });
  const missing = [...verdicts.keys()].filter((p) => !seen.has(p));
  if (missing.length > 0) {
    throw new Error(`The sheet is missing pairs: ${missing.join(', ')}`);
  }
  return { rows: data.length, agreed, agreement: agreed / data.length };
}

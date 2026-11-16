import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { getCategory } from '../categories/categories.js';
import { llmCacheKey } from '../llm/file-cached-llm.js';
import type { Llm, LlmRequest } from '../llm/llm.js';
import type { MatchingService } from '../matching/matching.service.js';
import type { CompanyProfile } from '../matching/profile.js';
import type { ProcessRecord } from '../processes/processes.repository.js';

export type EvalProfile = CompanyProfile & { id: string; name: string };
/** Profile id → process id → the judge's label. */
export type Qrels = Record<
  string,
  Record<string, { relevant: boolean; rationale: string }>
>;

/** apps/api/evals, from src/evals and from the compiled dist/evals alike. */
export const EVALS_DIR = join(import.meta.dirname, '..', '..', 'evals');
const BATCH_SIZE = 10;
const DESCRIPTION_MAX_CHARS = 2000;

export const JUDGE_CRITERION =
  "Relevant means this company could realistically bid on this process as the main supplier, given what it sells. A process that only shares words with the company's business, or that needs a different kind of business, is not relevant.";

export const JUDGE_SYSTEM = `You judge whether Colombian public procurement processes (SECOP II) are relevant to a small company.

${JUDGE_CRITERION}

The company is described by the business categories it picked (each with what it does and does not include) and by its owner's own words. Read the owner's words as a real description of the business, even when informal or misspelled. A process with several items is relevant when the company could supply its main object, not just a minor item. Judge each process on its own; do not let the others in the list change your answer.

Answer every process listed, each id exactly once. For each, give a one-sentence rationale in Spanish.`;

const answerSchema = z.object({
  judgments: z.array(
    z.object({ id: z.string(), relevant: z.boolean(), rationale: z.string() }),
  ),
});

export function loadProfiles(dir = EVALS_DIR): EvalProfile[] {
  return JSON.parse(readFileSync(join(dir, 'profiles.json'), 'utf8'));
}

/** The union, by id, of the top 30 keyword, top 30 embedding and top 50 hybrid results. */
export async function poolFor(
  matching: MatchingService,
  profile: EvalProfile,
  now: Date,
): Promise<ProcessRecord[]> {
  const pool = new Map<string, ProcessRecord>();
  const runs = [
    { mode: 'keywords', limit: 30 },
    { mode: 'embeddings', limit: 30 },
    { mode: 'hybrid', limit: 50 },
  ] as const;
  for (const { mode, limit } of runs) {
    for (const p of await matching.retrieve(profile, { now, mode, limit })) {
      pool.set(p.id, p);
    }
  }
  return [...pool.values()];
}

export function profileText(profile: CompanyProfile): string {
  const categories = profile.categoryIds
    .map(getCategory)
    .map((c) => `- ${c.name}: ${c.description}`)
    .join('\n');
  const own = profile.description.trim() || '(sin descripción)';
  return `Company categories:\n${categories}\n\nThe owner describes the business:\n${own}`;
}

/** The part of a process description the judge (and the owner's review sheet) sees. */
export function judgedDescription(p: ProcessRecord): string {
  return Array.from(p.description).slice(0, DESCRIPTION_MAX_CHARS).join('');
}

function processText(p: ProcessRecord): string {
  const description = judgedDescription(p);
  const price =
    p.basePriceCop === null
      ? 'no indicado'
      : `$${p.basePriceCop.toLocaleString('es-CO')} COP`;
  return [
    `id: ${p.id}`,
    `Entity: ${p.entity}`,
    `Reference: ${p.reference ?? '-'}`,
    `Contracting method: ${p.modality}`,
    `Base price: ${price}`,
    `Description: ${description}`,
  ].join('\n');
}

/** The calls needed for the unlabeled processes of a pool, in id order so prompts are reproducible. */
export function judgeBatches(
  profile: EvalProfile,
  pool: ProcessRecord[],
  known: Qrels[string],
): { ids: string[]; prompt: string }[] {
  const todo = pool
    .filter((p) => !(p.id in known))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const batches = [];
  for (let i = 0; i < todo.length; i += BATCH_SIZE) {
    const batch = todo.slice(i, i + BATCH_SIZE);
    batches.push({
      ids: batch.map((p) => p.id),
      prompt: `${profileText(profile)}\n\nProcesses:\n\n${batch.map(processText).join('\n\n')}`,
    });
  }
  return batches;
}

export function estimateInputTokens(prompts: string[]): number {
  const chars = prompts.reduce((n, p) => n + JUDGE_SYSTEM.length + p.length, 0);
  return Math.ceil(chars / 4);
}

/** Judges the processes of `pool` not in `known`, 10 per call; returns `known` plus the new labels. */
export async function judgePool(
  llm: Llm,
  model: string,
  profile: EvalProfile,
  pool: ProcessRecord[],
  known: Qrels[string],
): Promise<Qrels[string]> {
  const labels = { ...known };
  for (const { ids, prompt } of judgeBatches(profile, pool, known)) {
    const sent: LlmRequest<z.infer<typeof answerSchema>>[] = [];
    let request = prompt;
    for (let attempt = 1; ; attempt++) {
      const call = {
        model,
        system: JUDGE_SYSTEM,
        prompt: request,
        schema: answerSchema,
        schemaName: 'RelevanceJudgments',
      };
      sent.push(call);
      const { object } = await llm.generateObject(call);
      const answered = object.judgments.map((j) => j.id);
      const valid =
        answered.length === ids.length &&
        new Set(answered).size === ids.length &&
        ids.every((id) => answered.includes(id));
      if (valid) {
        for (const { id, relevant, rationale } of object.judgments) {
          labels[id] = { relevant, rationale };
        }
        break;
      }
      if (attempt === 2) {
        // Both bad answers are recorded, so a re-run would replay them and fail again.
        const files = sent
          .map((r) => `evals/cache/llm/${llmCacheKey(r)}.json`)
          .join(' and ');
        throw new Error(
          `Judge answered [${answered.join(', ')}] for profile ${profile.id}, batch [${ids.join(', ')}], twice; expected each id exactly once. ` +
            `To retry, delete ${files} and re-run \`pnpm eval judge\`.`,
        );
      }
      // A different prompt, so the cache does not replay the bad answer.
      request = `${prompt}\n\nYour previous answer did not list each id exactly once. Answer exactly these ids, once each: ${ids.join(', ')}.`;
    }
  }
  return labels;
}

/** qrels.json text: profiles in `profileIds` order, process ids sorted, so re-judging diffs cleanly. */
export function qrelsJson(profileIds: string[], qrels: Qrels): string {
  const ordered: Qrels = {};
  for (const id of profileIds) {
    const labels = qrels[id] ?? {};
    ordered[id] = Object.fromEntries(
      Object.keys(labels)
        .sort()
        .map((k) => [k, labels[k]]),
    );
  }
  return JSON.stringify(ordered, null, 2) + '\n';
}

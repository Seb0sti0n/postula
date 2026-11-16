import {
  existsSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { getCategory } from '../categories/categories.js';
import { config } from '../config.js';
import type { Db } from '../db/db.module.js';
import * as schema from '../db/schema.js';
import { OllamaEmbedder } from '../embeddings/embedder.js';
import { FileCachedEmbedder } from '../embeddings/file-cached-embedder.js';
import {
  EVALS_DIR,
  estimateInputTokens,
  judgeBatches,
  judgedDescription,
  judgePool,
  loadProfiles,
  poolFor,
  qrelsJson,
  type EvalProfile,
  type Qrels,
} from '../evals/judge.js';
import {
  parseCsv,
  sampleForReview,
  scoreReview,
  toCsv,
} from '../evals/review.js';
import { freezeSnapshot, loadSnapshot } from '../evals/snapshot.js';
import { FileCachedLlm } from '../llm/file-cached-llm.js';
import { AiSdkLlm } from '../llm/llm.js';
import { MatchingService } from '../matching/matching.service.js';
import { ProcessesRepository } from '../processes/processes.repository.js';

// `pnpm eval <command>`: matching evaluation tools. Runs without starting Nest.
// Compiled to dist/cli/eval.js, so apps/api is two levels up.
const apiDir = join(import.meta.dirname, '..', '..');
const command = process.argv[2];
const flag = (name: string) => process.argv.includes(name);

const SNAPSHOT_DIR = join(EVALS_DIR, 'snapshot');
const QRELS_FILE = join(EVALS_DIR, 'qrels.json');
const REVIEW_FILE = join(EVALS_DIR, 'owner-review.csv');
const AGREEMENT_FILE = join(EVALS_DIR, 'agreement.json');

function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

function readQrels(): Qrels {
  return existsSync(QRELS_FILE)
    ? JSON.parse(readFileSync(QRELS_FILE, 'utf8'))
    : {};
}

/** Loads the frozen snapshot into the test database and runs `work` against it. */
async function withSnapshot(
  work: (db: Db, frozenAt: Date) => Promise<void>,
): Promise<void> {
  if (!existsSync(join(SNAPSHOT_DIR, 'meta.json'))) {
    throw new Error(
      `No snapshot in ${SNAPSHOT_DIR}; run \`pnpm eval freeze\` first`,
    );
  }
  // The eval replaces every row, so it never touches the development database.
  const db = drizzle({ connection: config.testDatabaseUrl, schema });
  try {
    const { frozenAt, count } = await loadSnapshot(db, SNAPSHOT_DIR);
    console.log(
      `Loaded ${count} processes frozen at ${frozenAt.toISOString()}`,
    );
    await work(db, frozenAt);
  } finally {
    await db.$client.end();
  }
}

function matchingFor(db: Db): MatchingService {
  const embedder = new FileCachedEmbedder(
    new OllamaEmbedder(),
    join(EVALS_DIR, 'cache', 'embeddings'),
  );
  return new MatchingService(new ProcessesRepository(db), embedder);
}

async function judge(): Promise<void> {
  const estimate = flag('--estimate');
  const apiKey = config.anthropicApiKey;
  if (!estimate && !apiKey) {
    throw new Error(
      'ANTHROPIC_API_KEY is not set. Set it in .env, or run `pnpm eval judge --estimate` to see the cost first.',
    );
  }
  const profiles = loadProfiles();
  const ids = profiles.map((p) => p.id);
  const qrels = readQrels();
  await withSnapshot(async (db, now) => {
    const matching = matchingFor(db);
    if (estimate) {
      const prompts: string[] = [];
      let pairs = 0;
      for (const profile of profiles) {
        const pool = await poolFor(matching, profile, now);
        const batches = judgeBatches(profile, pool, qrels[profile.id] ?? {});
        pairs += batches.reduce((n, b) => n + b.ids.length, 0);
        prompts.push(...batches.map((b) => b.prompt));
      }
      console.log(`Pairs to judge: ${pairs}`);
      console.log(`Calls: ${prompts.length}`);
      console.log(
        `Estimated input tokens: ${estimateInputTokens(prompts)} (prompt characters / 4)`,
      );
      return;
    }
    const llm = new FileCachedLlm(
      new AiSdkLlm(apiKey!),
      join(EVALS_DIR, 'cache', 'llm'),
    );
    for (const [i, profile] of profiles.entries()) {
      const pool = await poolFor(matching, profile, now);
      const known = qrels[profile.id] ?? {};
      qrels[profile.id] = await judgePool(
        llm,
        config.judgeModel,
        profile,
        pool,
        known,
      );
      // Written after each profile, so a failed run resumes where it stopped.
      writeAtomic(QRELS_FILE, qrelsJson(ids, qrels));
      const relevant = Object.values(qrels[profile.id]).filter(
        (l) => l.relevant,
      ).length;
      console.log(
        `[${i + 1}/${profiles.length}] ${profile.id}: pool ${pool.length}, ${relevant} relevant`,
      );
    }
    console.log(`Wrote ${QRELS_FILE}`);
  });
}

/** The four leading columns of a review row, which also identify it when scoring. */
function reviewKey(
  profile: EvalProfile,
  process: { entity: string; description: string },
): string[] {
  const names = profile.categoryIds.map((id) => getCategory(id).name);
  const sells = [names.join('; '), profile.description.trim()]
    .filter(Boolean)
    .join('. ');
  return [profile.name, sells, process.entity, process.description];
}

async function review(): Promise<void> {
  if (!existsSync(QRELS_FILE)) {
    throw new Error(`No ${QRELS_FILE}; run \`pnpm eval judge\` first`);
  }
  const score = flag('--score');
  if (score && !existsSync(REVIEW_FILE)) {
    throw new Error(`No ${REVIEW_FILE}; run \`pnpm eval review\` first`);
  }
  const profiles = loadProfiles();
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const { pairs, short } = sampleForReview(
    profiles.map((p) => p.id),
    readQrels(),
  );
  for (const note of short) console.warn(`Sample is short: ${note}`);
  await withSnapshot(async (db) => {
    const repository = new ProcessesRepository(db);
    const found = await repository.findByIds([
      ...new Set(pairs.map((p) => p.processId)),
    ]);
    const processes = new Map(found.map((p) => [p.id, p]));
    const rows = pairs.map((pair) => {
      const process = processes.get(pair.processId);
      if (!process) {
        throw new Error(
          `Process ${pair.processId} is in qrels.json but not in the snapshot`,
        );
      }
      const key = reviewKey(byId.get(pair.profileId)!, {
        entity: process.entity,
        description: judgedDescription(process),
      });
      return { key, relevant: pair.relevant };
    });
    if (score) {
      const result = scoreReview(
        parseCsv(readFileSync(REVIEW_FILE, 'utf8')),
        rows,
      );
      writeAtomic(AGREEMENT_FILE, JSON.stringify(result, null, 2) + '\n');
      console.log(
        `Owner agreed with the judge on ${result.agreed} of ${result.rows} (${(result.agreement * 100).toFixed(1)}%)`,
      );
      return;
    }
    const header = [
      'empresa',
      'qué vende',
      'entidad',
      'descripción del proceso',
      'owner_relevant',
    ];
    writeAtomic(
      REVIEW_FILE,
      toCsv([header, ...rows.map((r) => [...r.key, ''])]),
    );
    console.log(
      `Wrote ${rows.length} pairs to ${REVIEW_FILE}; fill owner_relevant with si or no`,
    );
  });
}

try {
  if (command === 'freeze') {
    const db = drizzle({ connection: config.databaseUrl, schema });
    try {
      const dir = join(apiDir, 'evals', 'snapshot');
      const { count } = await freezeSnapshot(db, dir, new Date());
      const kb = statSync(join(dir, 'processes.jsonl.gz')).size / 1024;
      console.log(`Froze ${count} processes (${kb.toFixed(0)} KB) into ${dir}`);
    } finally {
      await db.$client.end();
    }
  } else if (command === 'judge') {
    await judge();
  } else if (command === 'review') {
    await review();
  } else {
    throw new Error(
      `Unknown command "${command ?? ''}". Available: freeze, judge [--estimate], review [--score]`,
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

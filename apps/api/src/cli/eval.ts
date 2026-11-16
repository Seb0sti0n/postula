import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { writeAtomic } from '../common/atomic-write.js';
import { truncate } from '../common/truncate.js';
import { config } from '../config.js';
import { assertSeparateTestDb } from '../db/test-db-guard.js';
import type { Db } from '../db/db.module.js';
import * as schema from '../db/schema.js';
import { OllamaEmbedder } from '../embeddings/embedder.js';
import { FileCachedEmbedder } from '../embeddings/file-cached-embedder.js';
import {
  EVALS_DIR,
  MAX_OUTPUT_TOKENS_PER_CALL,
  MIN_OUTPUT_TOKENS_PER_CALL,
  estimate,
  judgeBatches,
  judgedDescription,
  judgePool,
  loadProfiles,
  poolFor,
  qrelsJson,
  readQrels,
  type EvalProfile,
} from '../evals/judge.js';
import {
  hasOwnerAnswers,
  parseCsv,
  reviewSheet,
  sampleForReview,
  scoreReview,
  toCsv,
} from '../evals/review.js';
import {
  EXPAND_RERANK_CONFIG,
  RERANK_CONFIG,
  expandRerankConfig,
  rerankConfig,
  retrievalConfig,
} from '../evals/configs.js';
import { runEval } from '../evals/runner.js';
import {
  baselineFrom,
  checkGate,
  parseBaseline,
  parseRunArgs,
  renderMarkdown,
  renderTable,
} from '../evals/report.js';
import type { EvalConfig } from '../evals/metrics.js';
import { freezeSnapshot, loadSnapshot } from '../evals/snapshot.js';
import { FileCachedLlm, LlmCacheMissError } from '../llm/file-cached-llm.js';
import { AiSdkLlm, type Llm } from '../llm/llm.js';
import { costUsd } from '../llm/prices.js';
import { expandTerms } from '../matching/expand.js';
import {
  MatchingService,
  type RetrievalMode,
} from '../matching/matching.service.js';
import { ProcessesRepository } from '../processes/processes.repository.js';

// `pnpm eval <command>`: matching evaluation tools. Runs without starting Nest.
const API_DIR = join(EVALS_DIR, '..');
const command = process.argv[2];
const flag = (name: string) => process.argv.includes(name);

const SNAPSHOT_DIR = join(EVALS_DIR, 'snapshot');
const QRELS_FILE = join(EVALS_DIR, 'qrels.json');
const REVIEW_FILE = join(EVALS_DIR, 'owner-review.csv');
const AGREEMENT_FILE = join(EVALS_DIR, 'agreement.json');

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
  assertSeparateTestDb(config.testDatabaseUrl, config.databaseUrl);
  // shortcut: the eval shares the test database with the test suite; do not run them at the same time. Give the eval its own database if CI runs both in parallel.
  const db = drizzle({ connection: config.testDatabaseUrl, schema });
  try {
    // A fresh clone's test database has no tables yet.
    await migrate(db, { migrationsFolder: join(API_DIR, 'drizzle') });
    const { frozenAt, count } = await loadSnapshot(db, SNAPSHOT_DIR);
    console.log(
      `Loaded ${count} processes frozen at ${frozenAt.toISOString()}`,
    );
    await work(db, frozenAt);
  } finally {
    await db.$client.end();
  }
}

function matchingFor(
  db: Db,
  record = true,
  llm: Llm | null = null,
): MatchingService {
  const embedder = new FileCachedEmbedder(
    record ? new OllamaEmbedder() : null,
    join(EVALS_DIR, 'cache', 'embeddings'),
  );
  return new MatchingService(new ProcessesRepository(db), embedder, llm);
}

async function judge(): Promise<void> {
  const estimateOnly = flag('--estimate');
  const apiKey = config.anthropicApiKey;
  if (!estimateOnly && !apiKey) {
    throw new Error(
      'ANTHROPIC_API_KEY is not set. Set it in .env, or run `pnpm eval judge --estimate` to see the cost first.',
    );
  }
  const profiles = loadProfiles();
  const ids = profiles.map((p) => p.id);
  const qrels = readQrels(QRELS_FILE);
  await withSnapshot(async (db, now) => {
    const matching = matchingFor(db);
    // Shares its recordings with `pnpm eval run`; --estimate never calls the API.
    const llm = new FileCachedLlm(
      estimateOnly ? null : new AiSdkLlm(apiKey!),
      join(EVALS_DIR, 'cache', 'llm'),
    );
    // The terms match({ expand: true }) searches with: same model, prompt and schema, so the same recording.
    // A failure stops the run: without them the pool misses what hybrid+expand+rerank serves.
    const expansion = (profile: EvalProfile) =>
      expandTerms(llm, config.rerankModel, profile);
    if (estimateOnly) {
      const batches: { ids: string[]; prompt: string }[] = [];
      const unexpanded: string[] = [];
      for (const profile of profiles) {
        let terms: string[] = [];
        try {
          terms = await expansion(profile);
        } catch (error) {
          if (!(error instanceof LlmCacheMissError)) throw error;
          unexpanded.push(profile.id);
        }
        const pool = await poolFor(matching, profile, now, terms);
        batches.push(...judgeBatches(profile, pool, qrels[profile.id] ?? {}));
      }
      const e = estimate(config.judgeModel, batches);
      console.log(`Pairs to judge: ${e.pairs}`);
      console.log(`Calls: ${e.calls}`);
      console.log(
        `Estimated input tokens: ${e.inputTokens} (prompt characters / 4)`,
      );
      console.log(
        `Output tokens: unknown, assumed ${MIN_OUTPUT_TOKENS_PER_CALL.toLocaleString('en-US')}–${MAX_OUTPUT_TOKENS_PER_CALL.toLocaleString('en-US')} per call (includes the model's thinking)`,
      );
      console.log(
        `Estimated cost: $${e.minUsd.toFixed(2)}–$${e.maxUsd.toFixed(2)} (${config.judgeModel})`,
      );
      if (unexpanded.length > 0) {
        console.log(
          `Low estimate: no recorded term expansion for ${unexpanded.join(', ')}, so their expanded candidates are not counted.`,
        );
      }
      return;
    }
    const spent = { inputTokens: 0, outputTokens: 0 };
    for (const [i, profile] of profiles.entries()) {
      const terms = await expansion(profile);
      const pool = await poolFor(matching, profile, now, terms);
      const known = qrels[profile.id] ?? {};
      const { labels, usage } = await judgePool(
        llm,
        config.judgeModel,
        profile,
        pool,
        known,
      );
      qrels[profile.id] = labels;
      spent.inputTokens += usage.inputTokens;
      spent.outputTokens += usage.outputTokens;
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
    // Replayed recordings report their original usage, so a resumed run counts them again.
    console.log(
      `Judge tokens: ${spent.inputTokens} input, ${spent.outputTokens} output; cost $${costUsd(config.judgeModel, spent).toFixed(2)} (${config.judgeModel}, replayed recordings included)`,
    );
  });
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
    readQrels(QRELS_FILE),
  );
  for (const note of short) console.warn(`Sample is short: ${note}`);
  if (
    !score &&
    !flag('--force') &&
    existsSync(REVIEW_FILE) &&
    hasOwnerAnswers(parseCsv(readFileSync(REVIEW_FILE, 'utf8')))
  ) {
    throw new Error(
      `${REVIEW_FILE} already has owner answers; score it with \`pnpm eval review --score\`, or pass --force to overwrite it`,
    );
  }
  if (score) {
    const result = scoreReview(
      parseCsv(readFileSync(REVIEW_FILE, 'utf8')),
      pairs,
    );
    writeAtomic(AGREEMENT_FILE, JSON.stringify(result, null, 2) + '\n');
    console.log(
      `Owner agreed with the judge on ${result.agreed} of ${result.rows} (${(result.agreement * 100).toFixed(1)}%)`,
    );
    return;
  }
  await withSnapshot(async (db) => {
    const ids = [...new Set(pairs.map((p) => p.processId))];
    const found = await new ProcessesRepository(db).findByIds(ids);
    const missing = ids.filter((id) => !found.some((p) => p.id === id));
    if (missing.length > 0) {
      throw new Error(
        `Processes ${missing.join(', ')} are in qrels.json but not in the snapshot`,
      );
    }
    const processes = new Map(
      found.map((p) => [
        p.id,
        { entity: p.entity, description: judgedDescription(p) },
      ]),
    );
    const sheet = reviewSheet(pairs, byId, processes);
    writeAtomic(REVIEW_FILE, toCsv(sheet));
    console.log(
      `Wrote ${pairs.length} pairs to ${REVIEW_FILE}; fill owner_relevant with si or no`,
    );
  });
}

const BASELINE_FILE = join(EVALS_DIR, 'baseline.json');
const MODES: RetrievalMode[] = ['keywords', 'embeddings', 'hybrid'];

async function run(): Promise<void> {
  const args = parseRunArgs(process.argv.slice(3), [
    ...MODES,
    RERANK_CONFIG,
    EXPAND_RERANK_CONFIG,
  ]);
  if (args.record && !config.anthropicApiKey) {
    throw new Error(
      'ANTHROPIC_API_KEY is not set; `pnpm eval run --record` needs it to record re-rank answers. Set it in .env.',
    );
  }
  if (!existsSync(QRELS_FILE)) {
    throw new Error(`No ${QRELS_FILE}; run \`pnpm eval judge\` first`);
  }
  const qrels = readQrels(QRELS_FILE);
  const profiles = loadProfiles();
  await withSnapshot(async (db, now) => {
    // Offline (no --record) a missing recording throws LlmCacheMissError and fails the run.
    const llm = new FileCachedLlm(
      args.record ? new AiSdkLlm(config.anthropicApiKey!) : null,
      join(EVALS_DIR, 'cache', 'llm'),
    );
    const matching = matchingFor(db, args.record, llm);
    const configs: EvalConfig[] = [
      ...MODES.map((mode) => retrievalConfig(matching, mode)),
      rerankConfig(matching),
      expandRerankConfig(matching),
    ];
    const scores = await runEval(configs, profiles, qrels, now);
    console.log(args.markdown ? renderMarkdown(scores) : renderTable(scores));
    if (args.updateBaseline) {
      const score = scores.find((s) => s.name === args.updateBaseline)!;
      writeAtomic(
        BASELINE_FILE,
        JSON.stringify(baselineFrom(score, now), null, 2) + '\n',
      );
      console.log(`Wrote ${BASELINE_FILE}`);
      return;
    }
    if (!existsSync(BASELINE_FILE)) {
      console.log(
        'No baseline.json yet; create it with `pnpm eval run --update-baseline=<config>`.',
      );
      return;
    }
    const baseline = parseBaseline(
      readFileSync(BASELINE_FILE, 'utf8'),
      BASELINE_FILE,
    );
    const failures = checkGate(scores, baseline, now);
    for (const f of failures) console.error(`REGRESSION: ${f}`);
    if (failures.length > 0) process.exitCode = 1;
  });
}

try {
  if (command === 'freeze') {
    const db = drizzle({ connection: config.databaseUrl, schema });
    try {
      const { count } = await freezeSnapshot(db, SNAPSHOT_DIR, new Date());
      const kb = statSync(join(SNAPSHOT_DIR, 'processes.jsonl.gz')).size / 1024;
      console.log(
        `Froze ${count} processes (${kb.toFixed(0)} KB) into ${SNAPSHOT_DIR}`,
      );
    } finally {
      await db.$client.end();
    }
  } else if (command === 'judge') {
    await judge();
  } else if (command === 'run') {
    await run();
  } else if (command === 'review') {
    await review();
  } else {
    throw new Error(
      `Unknown command "${command ?? ''}". Available: freeze, judge [--estimate], review [--score] [--force], run [--record] [--update-baseline=<config>] [--markdown]`,
    );
  }
} catch (error) {
  // A failed snapshot insert puts every embedding parameter in the message.
  const message = error instanceof Error ? error.message : String(error);
  console.error(truncate(message, 2_000));
  process.exitCode = 1;
}

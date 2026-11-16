import { z } from 'zod';
import { K, type ConfigScore } from './metrics.js';

export const GATE_TOLERANCE = 0.02;

const unit = z.number().finite().min(0).max(1);
const BaselineSchema = z.object({
  config: z.string(),
  precision: unit,
  recall: unit,
  frozenAt: z.string(),
});
export type Baseline = z.infer<typeof BaselineSchema>;

/** Parses baseline.json text; throws naming `file` when it is malformed or has the wrong shape. */
export function parseBaseline(text: string, file: string): Baseline {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON; fix or regenerate it`);
  }
  const parsed = BaselineSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(`${file} is not a valid baseline: ${parsed.error.message}`);
  }
  return parsed.data;
}

/** Failure messages; empty when the baseline config has not got worse on the snapshot `frozenAt`. */
export function checkGate(
  scores: ConfigScore[],
  baseline: Baseline,
  frozenAt: Date,
): string[] {
  if (new Date(baseline.frozenAt).getTime() !== frozenAt.getTime()) {
    return [
      `baseline was recorded on another snapshot (${baseline.frozenAt}); run --update-baseline`,
    ];
  }
  const score = scores.find((s) => s.name === baseline.config);
  if (!score) return [`baseline config "${baseline.config}" was not run`];
  if (score.recall === null) {
    return [
      `${baseline.config} has no recall (no profile has a relevant process in qrels.json); cannot gate`,
    ];
  }
  const got = { precision: score.precision, recall: score.recall };
  const failures: string[] = [];
  for (const metric of ['precision', 'recall'] as const) {
    // 1e-9 absorbs float error so exactly 0.02 below still passes.
    if (baseline[metric] - got[metric] > GATE_TOLERANCE + 1e-9) {
      failures.push(
        `${baseline.config} ${metric} ${got[metric].toFixed(3)} is more than ${GATE_TOLERANCE} below baseline ${baseline[metric].toFixed(3)}`,
      );
    }
  }
  return failures;
}

export function baselineFrom(score: ConfigScore, frozenAt: Date): Baseline {
  if (score.recall === null) {
    throw new Error(
      `${score.name} has no recall (no profile has a relevant process in qrels.json); refusing to write a baseline`,
    );
  }
  return {
    config: score.name,
    precision: score.precision,
    recall: score.recall,
    frozenAt: frozenAt.toISOString(),
  };
}

export function parseRunArgs(args: string[], configNames: string[]) {
  const prefix = '--update-baseline=';
  const update = args.find((a) => a.startsWith(prefix))?.slice(prefix.length);
  if (update !== undefined && !configNames.includes(update)) {
    throw new Error(
      `Unknown config "${update}" for --update-baseline. Available: ${configNames.join(', ')}`,
    );
  }
  return {
    record: args.includes('--record'),
    markdown: args.includes('--markdown'),
    updateBaseline: update,
  };
}

const RECALL_NOTE =
  'Recall is pooled recall: the share of the relevant processes that some method surfaced and the judge confirmed.';

const recallText = (s: ConfigScore) =>
  s.recall === null ? '—' : s.recall.toFixed(3);

export function renderTable(scores: ConfigScore[]): string {
  const width =
    Math.max('config'.length, ...scores.map((s) => s.name.length)) + 2;
  const rows = scores.map(
    (s) =>
      `${s.name.padEnd(width)}${s.precision.toFixed(3).padEnd(14)}${recallText(s).padEnd(16)}${s.unjudged}`,
  );
  return [
    `${'config'.padEnd(width)}${`precision@${K}`.padEnd(14)}${`pooled recall@${K}`.padEnd(16)}unjudged`,
    ...rows,
    RECALL_NOTE,
  ].join('\n');
}

export function renderMarkdown(scores: ConfigScore[]): string {
  return [
    `| config | precision@${K} | pooled recall@${K} | unjudged |`,
    '| --- | --- | --- | --- |',
    ...scores.map(
      (s) =>
        `| ${s.name} | ${s.precision.toFixed(3)} | ${recallText(s)} | ${s.unjudged} |`,
    ),
    '',
    RECALL_NOTE,
  ].join('\n');
}

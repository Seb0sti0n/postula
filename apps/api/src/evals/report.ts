import { K, type ConfigScore } from './metrics.js';

export const GATE_TOLERANCE = 0.02;

export type Baseline = {
  config: string;
  precision: number;
  recall: number;
  frozenAt: string;
};

/** Failure messages; empty when the baseline config has not got worse. */
export function checkGate(scores: ConfigScore[], baseline: Baseline): string[] {
  const score = scores.find((s) => s.name === baseline.config);
  if (!score) return [`baseline config "${baseline.config}" was not run`];
  const failures: string[] = [];
  for (const metric of ['precision', 'recall'] as const) {
    // 1e-9 absorbs float error so exactly 0.02 below still passes.
    if (baseline[metric] - score[metric] > GATE_TOLERANCE + 1e-9) {
      failures.push(
        `${baseline.config} ${metric} ${score[metric].toFixed(3)} is more than ${GATE_TOLERANCE} below baseline ${baseline[metric].toFixed(3)}`,
      );
    }
  }
  return failures;
}

export function baselineFrom(score: ConfigScore, frozenAt: Date): Baseline {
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

export function renderTable(scores: ConfigScore[]): string {
  const rows = scores.map(
    (s) =>
      `${s.name.padEnd(12)}${s.precision.toFixed(3).padEnd(14)}${s.recall.toFixed(3).padEnd(16)}${s.unjudged}`,
  );
  return [
    `${'config'.padEnd(12)}${`precision@${K}`.padEnd(14)}${`pooled recall@${K}`.padEnd(16)}unjudged`,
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
        `| ${s.name} | ${s.precision.toFixed(3)} | ${s.recall.toFixed(3)} | ${s.unjudged} |`,
    ),
    '',
    RECALL_NOTE,
  ].join('\n');
}

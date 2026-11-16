import type { EvalProfile, Qrels } from './judge.js';
import {
  precisionAtK,
  recallAtK,
  unjudgedAtK,
  type ConfigScore,
  type EvalConfig,
} from './metrics.js';

const mean = (xs: number[]) =>
  xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;

export async function runEval(
  configs: EvalConfig[],
  profiles: EvalProfile[],
  qrels: Qrels,
  now: Date,
): Promise<ConfigScore[]> {
  const scores: ConfigScore[] = [];
  for (const config of configs) {
    const precisions: number[] = [];
    const recalls: number[] = [];
    let unjudged = 0;
    for (const profile of profiles) {
      const labels = qrels[profile.id] ?? {};
      const relevant = new Set(
        Object.keys(labels).filter((id) => labels[id].relevant),
      );
      const ranked = [...new Set(await config.run(profile, now))];
      precisions.push(precisionAtK(ranked, relevant));
      const recall = recallAtK(ranked, relevant);
      if (recall !== null) recalls.push(recall);
      unjudged += unjudgedAtK(ranked, new Set(Object.keys(labels)));
    }
    scores.push({
      name: config.name,
      precision: mean(precisions),
      recall: recalls.length === 0 ? null : mean(recalls),
      unjudged,
    });
  }
  return scores;
}

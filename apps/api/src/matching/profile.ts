import { z } from 'zod';
import { CATEGORIES, getCategory } from '../categories/categories.js';
import { DEPARTMENTS } from './departments.js';

const knownIds = new Set(CATEGORIES.map((c) => c.id));

export const companyProfileSchema = z
  .object({
    categoryIds: z
      .array(z.string().refine((id) => knownIds.has(id), 'Unknown category'))
      .min(1)
      .max(3)
      .refine((ids) => new Set(ids).size === ids.length, 'Repeated category'),
    description: z.string().trim().max(1000),
    departments: z
      .array(z.enum(DEPARTMENTS))
      .max(DEPARTMENTS.length)
      .refine((d) => new Set(d).size === d.length, 'Repeated department'),
    minCop: z.number().int().nonnegative().nullable(),
    maxCop: z.number().int().nonnegative().nullable(),
  })
  .refine(
    (p) => p.minCop === null || p.maxCop === null || p.minCop <= p.maxCop,
    {
      message: 'minCop must not exceed maxCop',
      path: ['minCop'],
    },
  );

export type CompanyProfile = z.infer<typeof companyProfileSchema>;

/** The company as the re-ranker and the relevance judge read it. Prompts are cache keys: keep the text stable. */
export function profileText(profile: CompanyProfile): string {
  const categories = profile.categoryIds
    .map(getCategory)
    .map((c) => `- ${c.name}: ${c.description}`)
    .join('\n');
  const own = profile.description.trim() || '(sin descripción)';
  return `Company categories:\n${categories}\n\nThe owner describes the business:\n${own}`;
}

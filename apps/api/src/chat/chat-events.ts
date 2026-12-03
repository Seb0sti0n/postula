import { z } from 'zod';
import type { DegradedCause } from '../matching/match-events.js';
import { companyProfileSchema } from '../matching/profile.js';
import { qualificationsSchema } from './qualifications.js';

export const chatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(2000),
      }),
    )
    .min(1)
    .max(12)
    .refine(
      (m) => m.length === 0 || m.at(-1)!.role === 'user',
      'The last message must be a question',
    ),
  clientId: z
    .string()
    .regex(/^[0-9a-f-]{36}$/)
    .optional(),
  profile: companyProfileSchema.optional(),
  qualifications: qualificationsSchema.optional(),
});

export type ChatRequest = z.infer<typeof chatRequestSchema>;

export type ChatSource = {
  n: number;
  documentName: string;
  page: number;
  url: string | null;
};

export type ChatEvent =
  | { type: 'sources'; sources: ChatSource[] }
  | { type: 'delta'; text: string }
  | { type: 'done'; degraded: false }
  | { type: 'done'; degraded: true; cause: DegradedCause };

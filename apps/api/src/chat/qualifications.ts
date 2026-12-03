import { z } from 'zod';

export const qualificationsSchema = z.object({
  rupRegistered: z.boolean().nullable(),
  rupCodes: z
    .array(z.string().regex(/^\d{6}(\d{2})?$/))
    .max(20)
    .refine((c) => new Set(c).size === c.length, 'Repeated code'),
  yearsExperience: z.number().int().min(0).max(100).nullable(),
  pastContracts: z.string().trim().max(1000),
  assetsCop: z.number().int().nonnegative().nullable(),
  liquidityRatio: z.number().nonnegative().nullable(),
  debtRatio: z.number().min(0).max(1000).nullable(), // percent
  teamSize: z.number().int().min(0).max(100000).nullable(),
  certifications: z.string().trim().max(500),
});

export type Qualifications = z.infer<typeof qualificationsSchema>;

/** One line per filled field, or null when the company gave none. */
export function qualificationsText(q: Qualifications): string | null {
  const lines = [
    q.rupRegistered !== null &&
      `RUP registered: ${q.rupRegistered ? 'yes' : 'no'}`,
    q.rupCodes.length > 0 && `RUP UNSPSC codes: ${q.rupCodes.join(', ')}`,
    q.yearsExperience !== null && `Experience: ${q.yearsExperience} years`,
    q.pastContracts && `Past contracts: ${q.pastContracts}`,
    q.assetsCop !== null && `Assets: ${q.assetsCop} COP`,
    q.liquidityRatio !== null && `Liquidity ratio: ${q.liquidityRatio}`,
    q.debtRatio !== null && `Debt ratio: ${q.debtRatio}%`,
    q.teamSize !== null && `Team size: ${q.teamSize}`,
    q.certifications && `Certifications: ${q.certifications}`,
  ].filter(Boolean);
  return lines.length ? lines.join('\n') : null;
}

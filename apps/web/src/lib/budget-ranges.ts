export type BudgetRange = {
  label: string;
  minCop: number | null;
  maxCop: number | null;
};

export const BUDGET_RANGES: readonly BudgetRange[] = [
  { label: 'Cualquiera', minCop: null, maxCop: null },
  { label: 'Hasta $50 millones', minCop: null, maxCop: 50_000_000 },
  { label: '$50 a $500 millones', minCop: 50_000_000, maxCop: 500_000_000 },
  {
    label: '$500 millones a $5.000 millones',
    minCop: 500_000_000,
    maxCop: 5_000_000_000,
  },
  { label: 'Más de $5.000 millones', minCop: 5_000_000_000, maxCop: null },
];

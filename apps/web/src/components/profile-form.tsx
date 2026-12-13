'use client';

import { useState } from 'react';
import type { CompanyProfile } from '@/lib/api-types';
import { BUDGET_RANGES } from '@/lib/budget-ranges';
import {
  EMPTY_QUALIFICATIONS,
  type Qualifications,
} from '@/lib/qualifications';
import { CategoryPicker, type CategoryOption } from './category-picker';
import { QualificationsFields } from './qualifications-fields';

const MAX_DESCRIPTION = 1000;

export function ProfileForm({
  categories,
  departments,
  initial,
  initialQualifications = EMPTY_QUALIFICATIONS,
  onSubmit,
}: {
  categories: readonly CategoryOption[];
  departments: readonly string[];
  initial?: Partial<CompanyProfile>;
  initialQualifications?: Qualifications;
  onSubmit: (profile: CompanyProfile, qualifications: Qualifications) => void;
}) {
  const [qualifications, setQualifications] = useState(initialQualifications);
  const [categoryIds, setCategoryIds] = useState(initial?.categoryIds ?? []);
  const [description, setDescription] = useState(initial?.description ?? '');
  const [selectedDeps, setSelectedDeps] = useState(initial?.departments ?? []);
  const [pickDeps, setPickDeps] = useState(!!initial?.departments?.length);
  const [budget, setBudget] = useState(() =>
    Math.max(
      0,
      BUDGET_RANGES.findIndex(
        (r) =>
          r.minCop === (initial?.minCop ?? null) &&
          r.maxCop === (initial?.maxCop ?? null),
      ),
    ),
  );

  return (
    <form
      className="max-w-[40rem] space-y-8"
      onSubmit={(e) => {
        e.preventDefault();
        if (categoryIds.length === 0) return;
        const { minCop, maxCop } = BUDGET_RANGES[budget]!;
        onSubmit(
          {
            categoryIds,
            description: description.trim(),
            departments: pickDeps ? selectedDeps : [],
            minCop,
            maxCop,
          },
          qualifications,
        );
      }}
    >
      <CategoryPicker
        categories={categories}
        value={categoryIds}
        onChange={setCategoryIds}
      />

      <div className="space-y-2">
        <label htmlFor="description" className="block text-lg font-bold">
          Cuéntanos con tus palabras qué ofreces (opcional)
        </label>
        <textarea
          id="description"
          rows={3}
          maxLength={MAX_DESCRIPTION}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          aria-describedby="description-count"
          className="w-full rounded-lg border-2 border-linea bg-superficie px-3 py-2"
        />
        <p
          id="description-count"
          className="text-right text-sm text-tinta-suave"
        >
          {description.length}/{MAX_DESCRIPTION}
        </p>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-lg font-bold">¿Dónde puedes trabajar?</legend>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['Todo el país', false],
              ['Elegir departamentos', true],
            ] as const
          ).map(([label, pick]) => (
            <label
              key={label}
              className="flex min-h-12 cursor-pointer items-center gap-2 rounded-lg border-2 border-linea bg-superficie px-4 has-[:checked]:border-sello"
            >
              <input
                type="radio"
                name="where"
                checked={pickDeps === pick}
                onChange={() => setPickDeps(pick)}
              />
              {label}
            </label>
          ))}
        </div>
        {pickDeps && (
          <div className="grid grid-cols-1 gap-1 pt-2 sm:grid-cols-2">
            {departments.map((d) => (
              <label key={d} className="flex min-h-12 items-center gap-2">
                <input
                  type="checkbox"
                  checked={selectedDeps.includes(d)}
                  onChange={(e) =>
                    setSelectedDeps(
                      e.target.checked
                        ? [...selectedDeps, d]
                        : selectedDeps.filter((x) => x !== d),
                    )
                  }
                />
                {d}
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <div className="space-y-2">
        <label htmlFor="budget" className="block text-lg font-bold">
          ¿Qué tamaño de contrato puedes manejar?
        </label>
        <select
          id="budget"
          value={budget}
          onChange={(e) => setBudget(Number(e.target.value))}
          className="min-h-12 w-full rounded-lg border-2 border-linea bg-superficie px-3 py-2"
        >
          {BUDGET_RANGES.map((r, i) => (
            <option key={r.label} value={i}>
              {r.label}
            </option>
          ))}
        </select>
      </div>

      <details
        id="mejora"
        open={location.hash === '#mejora'}
        // A closed section would hide the browser's error message and the submit would just do nothing.
        onInvalidCapture={(e) => {
          e.currentTarget.open = true;
        }}
        className="rounded-lg border-2 border-dashed border-linea px-4 py-3"
      >
        <summary className="cursor-pointer text-lg font-bold">
          Mejora tus resultados (opcional)
        </summary>
        <p className="pt-2 text-sm text-tinta-suave">
          Estos datos se guardan solo en este navegador y se envían con tus
          preguntas al chat.
        </p>
        <QualificationsFields
          value={qualifications}
          onChange={setQualifications}
        />
      </details>

      <button
        type="submit"
        disabled={categoryIds.length === 0}
        className="min-h-12 w-full rounded-lg bg-sello px-4 py-3 font-bold text-papel disabled:cursor-not-allowed disabled:opacity-50"
      >
        Ver procesos
      </button>
    </form>
  );
}

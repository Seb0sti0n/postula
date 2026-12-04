'use client';

import { useRef, useState } from 'react';

export type CategoryOption = { id: string; name: string; description: string };

export const MAX_CATEGORIES = 3;

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

export function CategoryPicker({
  categories,
  value,
  onChange,
}: {
  categories: readonly CategoryOption[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const q = fold(query.trim());
  const full = value.length >= MAX_CATEGORIES;
  const chosen = value.flatMap(
    (id) => categories.find((c) => c.id === id) ?? [],
  );
  const matches = categories.filter(
    (c) =>
      !value.includes(c.id) &&
      (!q || fold(`${c.name} ${c.description}`).includes(q)),
  );

  return (
    <div className="space-y-3">
      <label htmlFor="category-search" className="block text-lg font-semibold">
        ¿Qué vendes?
      </label>
      <input
        id="category-search"
        ref={searchRef}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault(); // Enter must not submit the profile form
        }}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Busca tu actividad, p. ej. aseo, software, obras"
        aria-describedby="category-hint"
        className="w-full rounded-lg border border-gray-400 px-3 py-2"
      />
      <p
        id="category-hint"
        aria-live="polite"
        className="text-sm text-gray-600 dark:text-gray-400"
      >
        {full ? 'Máximo 3 actividades' : 'Elige hasta 3 actividades.'}
      </p>
      {chosen.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {chosen.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                aria-label={`Quitar ${c.name}`}
                onClick={() => {
                  onChange(value.filter((id) => id !== c.id));
                  searchRef.current?.focus();
                }}
                className="rounded-full bg-blue-700 px-3 py-1 text-sm text-white"
              >
                {c.name} <span aria-hidden>×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul className="max-h-64 min-w-0 divide-y divide-gray-200 overflow-y-auto rounded-lg border border-gray-300">
        {matches.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              disabled={full}
              onClick={() => onChange([...value, c.id])}
              className="block min-h-12 w-full px-3 py-2 text-left hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-blue-950"
            >
              <span className="block font-medium">{c.name}</span>
              <span className="block text-sm text-gray-600 dark:text-gray-400">
                {c.description}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p
        aria-live="polite"
        className="text-sm text-gray-600 dark:text-gray-400"
      >
        {matches.length === 0 && 'No encontramos esa actividad.'}
      </p>
    </div>
  );
}

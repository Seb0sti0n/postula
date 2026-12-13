'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CompanyProfile } from '@/lib/api-types';
import { BUDGET_RANGES } from '@/lib/budget-ranges';
import { MatchList } from '@/components/match-list';
import { ProfileForm } from '@/components/profile-form';
import type { CategoryOption } from '@/components/category-picker';
import { failMatch, initialMatchState, reduceMatch } from '@/lib/match-state';
import { readMatchStream } from '@/lib/match-stream';
import { loadProfile, saveProfile } from '@/lib/profile-storage';
import {
  EMPTY_QUALIFICATIONS,
  hasQualifications,
  loadQualifications,
  saveQualifications,
  type Qualifications,
} from '@/lib/qualifications';

type Options = { categories: CategoryOption[]; departments: string[] };

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as T;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const list = (xs: string[]) =>
  xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs.at(-1)}`;

// Exported for its test: loadProfile already cleans stored data, so the page can't reach the fallbacks.
export function ResultsHeading({
  profile,
  categories,
}: {
  profile: CompanyProfile;
  categories: CategoryOption[];
}) {
  const activities = categories
    .filter((c) => profile.categoryIds.includes(c.id))
    .map((c) => lowerFirst(c.name));
  const { departments } = profile;
  const where = !departments.length
    ? 'En todo el país'
    : departments.length > 2
      ? `En ${departments.length} departamentos`
      : `En ${list(departments)}`;
  const range = BUDGET_RANGES.find(
    (r) => r.minCop === profile.minCop && r.maxCop === profile.maxCop,
  );
  // The "Cualquiera" range, or a stale saved budget matching none, means any size.
  const size =
    range && (range.minCop !== null || range.maxCop !== null)
      ? lowerFirst(range.label)
      : 'de cualquier tamaño';
  return (
    <div className="max-w-[56rem]">
      <h1 className="text-[1.75rem] font-extrabold">
        {activities.length
          ? `Procesos para ${list(activities)}`
          : 'Procesos abiertos'}
      </h1>
      <p className="text-tinta-suave">
        {where}, {size}.
      </p>
    </div>
  );
}

export default function Home() {
  const [options, setOptions] = useState<Options | null>(null);
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [profile, setProfile] = useState<Partial<CompanyProfile> | null>(null);
  const [qualifications, setQualifications] = useState(EMPTY_QUALIFICATIONS);
  const [editing, setEditing] = useState(true);
  const [openCount, setOpenCount] = useState<number | null>(null);
  const [state, setState] = useState(initialMatchState);
  const abortRef = useRef<AbortController | null>(null);
  const optionsAbortRef = useRef<AbortController | null>(null);

  const search = useCallback(async (p: CompanyProfile) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let s = initialMatchState;
    setState(s);
    try {
      const res = await fetch('/api/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error(String(res.status));
      let finished = false;
      for await (const event of readMatchStream(res.body)) {
        if (ctrl.signal.aborted) return;
        if (event.type === 'done') finished = true;
        s = reduceMatch(s, event);
        setState(s);
      }
      if (!finished) throw new Error('stream ended without done');
    } catch {
      if (ctrl.signal.aborted) return; // superseded or unmounted, not an error
      setState(failMatch(s));
    }
  }, []);

  const loadOptions = useCallback(() => {
    optionsAbortRef.current?.abort();
    const ctrl = new AbortController();
    optionsAbortRef.current = ctrl;
    setOptionsFailed(false);
    Promise.all([
      getJson<CategoryOption[]>('/api/categories', ctrl.signal),
      getJson<string[]>('/api/departments', ctrl.signal),
    ]).then(
      ([categories, departments]) => {
        if (ctrl.signal.aborted) return; // unmounted or superseded: start nothing
        setOptions({ categories, departments });
        // Only here, in an effect-driven callback, so server and first client render match.
        const saved = loadProfile(
          new Set(categories.map((c) => c.id)),
          new Set(departments),
        );
        setQualifications(loadQualifications());
        if (saved && saved.categoryIds?.length) {
          setProfile(saved);
          // A link to the optional section wants the form, not the results.
          if (location.hash === '#mejora') return;
          setEditing(false);
          void search(saved as CompanyProfile);
        }
      },
      () => {
        if (!ctrl.signal.aborted) setOptionsFailed(true);
      },
    );
  }, [search]);

  useEffect(() => {
    const ctrl = new AbortController();
    getJson<{ open: number }>('/api/processes/open-count', ctrl.signal).then(
      (r) => setOpenCount(r.open),
      () => {}, // the hero reads fine without the number
    );
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    loadOptions();
    return () => {
      optionsAbortRef.current?.abort();
      abortRef.current?.abort();
    };
  }, [loadOptions]);

  const submit = (p: CompanyProfile, q: Qualifications) => {
    history.replaceState(null, '', location.pathname); // drop #mejora so reload and Back show results
    saveProfile(p);
    saveQualifications(q);
    setQualifications(q);
    setProfile(p);
    setEditing(false);
    void search(p);
  };

  return (
    <main className="mx-auto w-full min-w-0 max-w-[72rem] space-y-6 px-4 py-6 sm:py-10">
      <header className="flex min-h-12 items-center justify-between gap-4">
        <span className="text-[1.375rem] font-extrabold">Postula</span>
        {!editing && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="min-h-12 rounded-lg border-2 border-linea bg-superficie px-4 font-bold"
          >
            Editar perfil
          </button>
        )}
      </header>
      {editing && (
        <section className="max-w-[40rem] space-y-3">
          <h1 className="text-[clamp(2.25rem,1.6rem+2.5vw,3.25rem)] font-extrabold tracking-tight">
            ¿Qué vende tu empresa?
          </h1>
          <p className="text-lg">
            Te mostramos los procesos del SECOP II a los que puedes presentarte.
            {openCount !== null && (
              <>
                {' '}
                Hoy hay{' '}
                <span className="font-extrabold text-sello">
                  {openCount.toLocaleString('es-CO')}
                </span>{' '}
                abiertos.
              </>
            )}
          </p>
        </section>
      )}
      {optionsFailed ? (
        <div className="space-y-3">
          <p>No pudimos cargar el formulario.</p>
          <button
            type="button"
            onClick={loadOptions}
            className="min-h-12 rounded-lg bg-sello px-4 font-bold text-papel"
          >
            Intentar de nuevo
          </button>
        </div>
      ) : !options ? (
        <p aria-live="polite">Cargando…</p>
      ) : editing ? (
        <ProfileForm
          categories={options.categories}
          departments={options.departments}
          initial={profile ?? undefined}
          initialQualifications={qualifications}
          onSubmit={submit}
        />
      ) : (
        <>
          <ResultsHeading
            profile={profile as CompanyProfile}
            categories={options.categories}
          />
          <MatchList
            state={state}
            nudge={
              !hasQualifications(qualifications) && (
                <p>
                  {/* Set the hash first: the form reads it when it mounts. */}
                  <a
                    href="#mejora"
                    onClick={() => {
                      history.replaceState(null, '', '#mejora');
                      setEditing(true);
                    }}
                    className="underline"
                  >
                    Completa tu perfil (RUP, experiencia, indicadores) para que
                    el chat pueda decirte si cumples los requisitos.
                  </a>
                </p>
              )
            }
            onRetry={() => profile && void search(profile as CompanyProfile)}
          />
        </>
      )}
    </main>
  );
}

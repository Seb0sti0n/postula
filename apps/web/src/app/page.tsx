'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CompanyProfile } from '@/lib/api-types';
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

export default function Home() {
  const [options, setOptions] = useState<Options | null>(null);
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [profile, setProfile] = useState<Partial<CompanyProfile> | null>(null);
  const [qualifications, setQualifications] = useState(EMPTY_QUALIFICATIONS);
  const [editing, setEditing] = useState(true);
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
    <main className="mx-auto w-full min-w-0 max-w-3xl space-y-6 px-4 py-6 sm:py-10">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold">Postula</h1>
        <p className="text-gray-600 dark:text-gray-400">
          Licitaciones abiertas del SECOP II a las que tu pyme puede
          presentarse.
        </p>
      </header>
      {optionsFailed ? (
        <div className="space-y-3">
          <p>No pudimos cargar el formulario.</p>
          <button
            type="button"
            onClick={loadOptions}
            className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white"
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
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="rounded-lg border border-gray-400 px-4 py-2 font-semibold"
          >
            Editar perfil
          </button>
          {!hasQualifications(qualifications) && (
            <p className="rounded-lg border border-blue-300 bg-blue-50 p-3 text-sm text-blue-900 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-100">
              {/* Set the hash first: the form reads it when it mounts. */}
              <a
                href="#mejora"
                onClick={() => {
                  history.replaceState(null, '', '#mejora');
                  setEditing(true);
                }}
                className="underline"
              >
                Completa tu perfil (RUP, experiencia, indicadores) para que el
                chat pueda decirte si cumples los requisitos.
              </a>
            </p>
          )}
          <MatchList
            state={state}
            onRetry={() => profile && void search(profile as CompanyProfile)}
          />
        </>
      )}
    </main>
  );
}

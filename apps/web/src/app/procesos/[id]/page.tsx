'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import type { CategoryOption } from '@/components/category-picker';
import { ChatPanel } from '@/components/chat-panel';
import { DocumentList } from '@/components/document-list';
import { EntityHistory } from '@/components/entity-history';
import { ProcessData } from '@/components/process-detail';
import { UploadBox } from '@/components/upload-box';
import type {
  CompanyProfile,
  DocumentView,
  ProcessDetail,
} from '@/lib/api-types';
import { getClientId } from '@/lib/client-id';
import { loadProfile } from '@/lib/profile-storage';
import { EMPTY_QUALIFICATIONS, loadQualifications } from '@/lib/qualifications';

const POLL_MS = 3000;
const POLL_MAX_MS = 3 * 60 * 1000;

type Load =
  | { kind: 'loading' }
  | { kind: 'not-found' }
  | { kind: 'error' }
  | { kind: 'ready'; detail: ProcessDetail };

const reading = (d: DocumentView) =>
  d.status === 'pending' || d.status === 'listed';

function ProcessView() {
  const id = useParams<{ id: string }>().id;
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [clientId, setClientId] = useState<string | null>(null);
  const [showUpload, setShowUpload] = useState(false);
  const [now, setNow] = useState<Date | null>(null);
  const [profile, setProfile] = useState<Partial<CompanyProfile> | null>(null);
  const [qualifications, setQualifications] = useState(EMPTY_QUALIFICATIONS);

  useEffect(() => {
    // The chat only uses the profile for relevance: without it (or offline) it still works.
    const ctrl = new AbortController();
    Promise.all([
      fetch('/api/categories', { signal: ctrl.signal }).then((r) => r.json()),
      fetch('/api/departments', { signal: ctrl.signal }).then((r) => r.json()),
    ]).then(
      ([categories, departments]: [CategoryOption[], string[]]) =>
        setProfile(
          loadProfile(
            new Set(categories.map((c) => c.id)),
            new Set(departments),
          ),
        ),
      () => {},
    );
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    const cid = getClientId();
    setClientId(cid);
    setQualifications(loadQualifications());
    setNow(new Date());
    const ctrl = new AbortController();
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = () => {
      if (!ctrl.signal.aborted && Date.now() - started < POLL_MAX_MS)
        timer = setTimeout(tick, POLL_MS);
    };
    const tick = async () => {
      try {
        const res = await fetch(
          `/api/processes/${encodeURIComponent(id)}?clientId=${cid}`,
          { signal: ctrl.signal },
        );
        if (ctrl.signal.aborted) return;
        if (res.status === 404) return setLoad({ kind: 'not-found' });
        if (!res.ok) throw new Error(String(res.status));
        const detail = (await res.json()) as ProcessDetail;
        if (ctrl.signal.aborted) return;
        setLoad({ kind: 'ready', detail });
        if (detail.documents.some(reading)) again();
      } catch {
        // Keep what is on screen and retry within the window; a first load that never succeeds shows the error.
        if (ctrl.signal.aborted) return;
        setLoad((l) => (l.kind === 'ready' ? l : { kind: 'error' }));
        again();
      }
    };
    void tick();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [id]);

  const addDocument = (doc: DocumentView) =>
    setLoad((l) =>
      l.kind === 'ready'
        ? {
            kind: 'ready',
            detail: {
              ...l.detail,
              documents: l.detail.documents.some((d) => d.id === doc.id)
                ? l.detail.documents.map((d) => (d.id === doc.id ? doc : d))
                : [...l.detail.documents, doc],
            },
          }
        : l,
    );

  const docs = load.kind === 'ready' ? load.detail.documents : [];
  const blocked = docs.some((d) => d.status === 'blocked');
  const needsUpload =
    load.kind === 'ready' &&
    !docs.some((d) => d.status === 'parsed') &&
    !docs.some(reading);
  const showBox = needsUpload || showUpload || blocked;

  return (
    <main className="mx-auto w-full min-w-0 max-w-6xl space-y-6 px-4 py-6 sm:py-10">
      <Link
        href="/"
        className="inline-block py-2 font-bold text-sello underline"
      >
        Volver a los resultados
      </Link>
      {load.kind === 'loading' && <p aria-live="polite">Cargando…</p>}
      {load.kind === 'not-found' && <p>Proceso no encontrado</p>}
      {load.kind === 'error' && <p>No pudimos cargar el proceso.</p>}
      {load.kind === 'ready' && now && clientId && (
        <div className="grid gap-9 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-10">
          <div className="min-w-0">
            <ProcessData process={load.detail.process} now={now} />
            <EntityHistory processId={id} entity={load.detail.process.entity} />
            <section className="mt-9 space-y-3">
              <h2 className="text-[1.375rem] font-extrabold">Documentos</h2>
              {showBox && (
                <UploadBox
                  processId={id}
                  clientId={clientId}
                  onUploaded={addDocument}
                  blocked={blocked}
                />
              )}
              <DocumentList
                documents={docs}
                listed={load.detail.documentsListed}
              />
              {!showBox && (
                <button
                  type="button"
                  onClick={() => setShowUpload(true)}
                  className="min-h-12 rounded-lg border-2 border-linea px-4 font-bold"
                >
                  Subir un PDF
                </button>
              )}
            </section>
          </div>
          <ChatPanel
            processId={id}
            clientId={clientId}
            profile={profile}
            qualifications={qualifications}
            chat={load.detail.chat}
            hasParsed={docs.some((d) => d.status === 'parsed')}
          />
        </div>
      )}
    </main>
  );
}

// useParams() reads the URL at request time, so Next needs a Suspense boundary above it.
export default function ProcessPage() {
  return (
    <Suspense fallback={<p className="px-4 py-6">Cargando…</p>}>
      <ProcessView />
    </Suspense>
  );
}

'use client';

import { useState } from 'react';
import type { DocumentView } from '@/lib/api-types';

const MAX_BYTES = 20 * 1024 * 1024;

export function UploadBox({
  processId,
  clientId,
  onUploaded,
}: {
  processId: string;
  clientId: string;
  onUploaded: (document: DocumentView) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const upload = async (file: File) => {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) return setError('El archivo debe ser un PDF.');
    if (file.size > MAX_BYTES)
      return setError('El archivo supera el máximo de 20 MB.');
    setError(null);
    setBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const res = await fetch(
        `/api/processes/${encodeURIComponent(processId)}/documents?clientId=${encodeURIComponent(clientId)}`,
        { method: 'POST', body },
      );
      if (!res.ok) {
        const { message } = (await res.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(message ?? 'No pudimos subir el archivo.');
      }
      onUploaded((await res.json()) as DocumentView);
    } catch (e) {
      setError(
        e instanceof Error && e.message
          ? e.message
          : 'No pudimos subir el archivo.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-gray-300 p-4 dark:border-gray-700">
      <p>
        ¿No pudimos leer el pliego? Descárgalo desde SECOP y súbelo aquí (PDF,
        máximo 20 MB). Los PDF escaneados todavía no se pueden leer.
      </p>
      <label className="block">
        <span className="mb-1 block text-sm font-semibold">Subir PDF</span>
        <input
          type="file"
          accept="application/pdf,.pdf"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void upload(file);
          }}
          className="block w-full max-w-full text-sm file:mr-3 file:min-h-12 file:cursor-pointer file:rounded-lg file:border-0 file:bg-blue-700 file:px-4 file:font-semibold file:text-white disabled:file:opacity-50"
        />
      </label>
      {busy && <p aria-live="polite">Subiendo…</p>}
      {error && (
        <p role="alert" className="break-words text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

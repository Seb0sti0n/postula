import type { DocumentStatus, DocumentView } from '@/lib/api-types';

const STATUS_TEXT: Record<DocumentStatus, string> = {
  listed: 'Leyendo…',
  pending: 'Leyendo…',
  parsed: 'Leído',
  'no-text': 'Escaneado, sin texto',
  failed: 'No se pudo descargar',
  'too-large': 'Muy grande para leerlo aquí',
  unsupported: 'Solo enlace',
  skipped: 'No leído (límite por proceso)',
  blocked: 'SECOP no deja descargarlo aquí',
};

export function DocumentList({
  documents,
  listed = true,
}: {
  documents: DocumentView[];
  /** False when SECOP's list was never read: an empty list is then unknown, not empty. */
  listed?: boolean;
}) {
  if (documents.length === 0)
    return (
      <p className="text-gray-600 dark:text-gray-400">
        {listed
          ? 'Este proceso no tiene documentos publicados.'
          : 'Todavía no pudimos consultar los documentos en SECOP. Puedes verlos con el enlace “Ver en SECOP”.'}
      </p>
    );
  return (
    <>
      {documents.some((d) => d.status === 'blocked') && (
        <p className="text-gray-600 dark:text-gray-400">
          SECOP está bloqueando las descargas automáticas. Abre el documento con
          su enlace y súbelo aquí para que el chat lo lea.
        </p>
      )}
      <ul aria-live="polite" className="space-y-2">
        {documents.map((d) => (
          <li
            key={d.id}
            className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-lg border border-gray-300 px-4 py-2 dark:border-gray-700"
          >
            {d.url ? (
              <a
                href={d.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 break-words font-medium text-blue-700 underline dark:text-blue-400"
              >
                {d.name}
              </a>
            ) : (
              <span className="min-w-0 break-words font-medium">{d.name}</span>
            )}
            <span className="text-sm text-gray-600 dark:text-gray-400">
              {d.status === 'failed' && d.source === 'upload'
                ? 'No se pudo leer'
                : STATUS_TEXT[d.status]}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

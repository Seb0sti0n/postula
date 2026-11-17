import type { ReactNode } from 'react';
import type { ChatSource } from './api-types';

/** Turns each [n] into a link to source n; a marker with no source stays plain text. */
export function renderCitations(
  text: string,
  sources: ChatSource[],
): ReactNode[] {
  return text.split(/(\[\d+\])/).map((part, i) => {
    const n = /^\[(\d+)\]$/.exec(part)?.[1];
    const source = n && sources.find((s) => s.n === Number(n));
    if (!source) return part;
    const title = `${source.documentName}, página ${source.page}`;
    if (!source.url)
      return (
        <span key={i} title={title}>
          {part}
        </span>
      );
    return (
      <a
        key={i}
        href={source.url}
        target="_blank"
        rel="noopener noreferrer"
        title={title}
        className="text-blue-700 underline dark:text-blue-400"
      >
        {part}
      </a>
    );
  });
}

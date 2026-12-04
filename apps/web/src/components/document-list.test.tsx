// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DocumentStatus, DocumentView } from '@/lib/api-types';
import { DocumentList } from './document-list';

afterEach(cleanup);

const BLOCKED_NOTE =
  'SECOP está bloqueando las descargas automáticas. Abre el documento con su enlace y súbelo aquí para que el chat lo lea.';

const doc = (
  status: DocumentStatus,
  over: Partial<DocumentView> = {},
): DocumentView => ({
  id: status,
  name: `doc-${status}`,
  extension: 'pdf',
  sizeBytes: null,
  uploadedAt: null,
  url: null,
  source: 'secop',
  status,
  ...over,
});

describe('DocumentList', () => {
  it('shows each status in Spanish', () => {
    const cases: [DocumentStatus, string][] = [
      ['listed', 'Leyendo…'],
      ['pending', 'Leyendo…'],
      ['parsed', 'Leído'],
      ['no-text', 'Escaneado, sin texto'],
      ['failed', 'No se pudo descargar'],
      ['too-large', 'Muy grande para leerlo aquí'],
      ['unsupported', 'Solo enlace'],
      ['skipped', 'No leído (límite por proceso)'],
      ['blocked', 'SECOP no deja descargarlo aquí'],
    ];
    render(<DocumentList documents={cases.map(([s]) => doc(s))} />);
    for (const [s, text] of cases) {
      const row = screen.getByText(`doc-${s}`).closest('li')!;
      expect(row.textContent).toContain(text);
    }
  });

  it('an empty list says there are no documents', () => {
    render(<DocumentList documents={[]} />);
    expect(
      screen.getByText('Este proceso no tiene documentos publicados.'),
    ).toBeTruthy();
  });

  it('an empty list that was never read from SECOP does not claim there are none', () => {
    render(<DocumentList documents={[]} listed={false} />);
    expect(screen.queryByText(/no tiene documentos/)).toBeNull();
    expect(
      screen.getByText(
        'Todavía no pudimos consultar los documentos en SECOP. Puedes verlos con el enlace “Ver en SECOP”.',
      ),
    ).toBeTruthy();
  });

  it('explains once how to read documents SECOP blocks', () => {
    render(<DocumentList documents={[doc('blocked'), doc('parsed')]} />);
    expect(screen.getAllByText(BLOCKED_NOTE)).toHaveLength(1);
  });

  it('no blocked documents, no note', () => {
    render(<DocumentList documents={[doc('parsed')]} />);
    expect(screen.queryByText(BLOCKED_NOTE)).toBeNull();
  });

  it('a failed upload says it could not be read', () => {
    render(<DocumentList documents={[doc('failed', { source: 'upload' })]} />);
    expect(screen.getByText('No se pudo leer')).toBeTruthy();
  });

  it('links SECOP documents in a new tab', () => {
    render(
      <DocumentList
        documents={[doc('parsed', { url: 'https://secop.example/a.pdf' })]}
      />,
    );
    const link = screen.getByRole('link', { name: 'doc-parsed' });
    expect(link.getAttribute('href')).toBe('https://secop.example/a.pdf');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('document statuses are in a polite live region', () => {
    const { container } = render(<DocumentList documents={[doc('pending')]} />);
    const region = container.querySelector('[aria-live="polite"]');
    expect(region?.textContent).toContain('Leyendo…');
  });
});

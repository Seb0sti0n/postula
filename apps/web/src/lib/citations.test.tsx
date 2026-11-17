// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatSource } from './api-types';
import { renderCitations } from './citations';

afterEach(cleanup);
const secop: ChatSource = {
  n: 1,
  documentName: 'pliego.pdf',
  page: 3,
  url: 'https://secop.example/doc',
};

describe('renderCitations', () => {
  it('links a known citation to its page', () => {
    render(<p>{renderCitations('Piden experiencia [1].', [secop])}</p>);
    const link = screen.getByRole('link', { name: '[1]' });
    expect(link.getAttribute('href')).toBe('https://secop.example/doc');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('title')).toBe('pliego.pdf, página 3');
  });

  it('leaves [9] as text when there are four sources', () => {
    const sources = [1, 2, 3, 4].map((n) => ({ ...secop, n }));
    render(<p>{renderCitations('Dato [9]', sources)}</p>);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Dato [9]')).toBeTruthy();
  });

  it('an upload source is not a link', () => {
    render(<p>{renderCitations('Dato [1]', [{ ...secop, url: null }])}</p>);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('[1]').getAttribute('title')).toBe(
      'pliego.pdf, página 3',
    );
  });
});

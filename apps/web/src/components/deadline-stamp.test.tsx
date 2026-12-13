// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DeadlineStamp } from './deadline-stamp';

const now = new Date('2026-12-03T15:00:00Z');

describe('DeadlineStamp', () => {
  it('shows the Bogotá day and month', () => {
    render(<DeadlineStamp deadline="2026-12-10T03:00:00Z" now={now} />);
    expect(screen.getByText('9')).toBeTruthy();
    expect(screen.getByText('dic')).toBeTruthy();
    expect(screen.getByText('en 6 días')).toBeTruthy();
  });

  it('today and tomorrow are urgent, later is not', () => {
    const urgent = (deadline: string) => {
      const { container } = render(<DeadlineStamp deadline={deadline} now={now} />);
      return container.firstElementChild?.getAttribute('data-urgent');
    };
    expect(urgent('2026-12-03T22:00:00Z')).toBe('true');
    expect(urgent('2026-12-04T22:00:00Z')).toBe('true');
    expect(urgent('2026-12-10T22:00:00Z')).toBe('false');
  });

  it('has an accessible label with the full date', () => {
    render(<DeadlineStamp deadline="2026-12-10T03:00:00Z" now={now} />);
    expect(screen.getByLabelText("Cierra el 9 de dic de 2026, 10:00 p. m.")).toBeTruthy();
  });
});

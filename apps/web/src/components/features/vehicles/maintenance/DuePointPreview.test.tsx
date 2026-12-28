import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DuePointPreview } from './DuePointPreview';

const now = new Date('2026-12-28T12:00:00Z');

describe('DuePointPreview', () => {
  it('keeps an empty status region while there is no due point', () => {
    render(<DuePointPreview due={null} oneTime={false} now={now} />);

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('describes an upcoming due point', () => {
    render(
      <DuePointPreview due={{ mileage: 68538 }} oneTime={false} now={now} currentMileage={65328} />,
    );

    expect(screen.getByRole('status').textContent).toBe('Next due at 68,538 mi, 3,210 mi from now');
  });

  it('updates the same status node, so the change is announced', () => {
    const { rerender } = render(<DuePointPreview due={null} oneTime={false} now={now} />);
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-atomic', 'true');

    rerender(<DuePointPreview due={{ mileage: 68538 }} oneTime={false} now={now} />);

    expect(screen.getByRole('status')).toBe(status);
    expect(status).not.toBeEmptyDOMElement();
  });

  it('warns, with a decorative icon, when the point is already past', () => {
    render(
      <DuePointPreview due={{ mileage: 63538 }} oneTime={false} now={now} currentMileage={65328} />,
    );

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('This will be overdue immediately, by 1,790 mi');
    expect(status.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('words a one-time schedule as "Due"', () => {
    render(<DuePointPreview due={{ mileage: 68538 }} oneTime now={now} currentMileage={65328} />);

    expect(screen.getByRole('status').textContent).toMatch(/^Due at/);
  });
});

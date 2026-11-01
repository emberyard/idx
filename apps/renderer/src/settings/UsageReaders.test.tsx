import { describe, expect, it } from 'vitest';
import { usageLimitLabel } from '#config';
import { UsageMeter } from '../accounts/parts';
import { render, screen } from '@testing-library/react';

describe('usage limit labels (ticket 770)', () => {
  it('maps the credit codename to Cloud session credit and keeps the raw name on the tooltip', () => {
    const cloud = usageLimitLabel('iguana_necktie', Date.UTC(2026, 10, 5, 7, 59));
    expect(cloud.label).toBe('Cloud session credit');
    expect(cloud.tooltip).toBe('iguana necktie');
    expect(cloud.role).toBe('cloud');
    expect(usageLimitLabel('seven_day').label).toBe('This week');
    expect(usageLimitLabel('five_hour').label).toBe('5-hour window');
    expect(usageLimitLabel('mystery_bucket').label).toBe('Other limit');
    expect(usageLimitLabel('mystery_bucket').tooltip).toBe('mystery bucket');
  });

  it('draws the weekly bar before the credit line', () => {
    const now = Date.now();
    render(<UsageMeter usage={{
      accountId: 'a', updatedAt: now, windows: [
        { id: 'iguana_necktie', percent: 94, resetsAt: now + 86_400_000, left: 15, cap: 250 },
        { id: 'five_hour', percent: 12, resetsAt: now + 3_600_000 },
        { id: 'seven_day', percent: 40, resetsAt: now + 86_400_000 },
      ],
    }} />);
    const meter = screen.getByTestId('usage-meter');
    const ids = [...meter.querySelectorAll('[data-usage-window], [data-usage-pot]')].map((n) => n.getAttribute('data-usage-window') ?? n.getAttribute('data-usage-pot'));
    expect(ids).toEqual(['seven_day', 'five_hour', 'iguana_necktie']);
    expect(screen.getByText(/Cloud session credit/)).toHaveTextContent('$15.00 of $250.00');
    expect(meter.querySelector('[data-usage-pot]')?.getAttribute('title')).toBe('iguana necktie');
  });
});

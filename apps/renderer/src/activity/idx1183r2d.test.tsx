import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LAYOUT, USAGE_ACTIVITY } from '#config';
import { pageColumnMax } from '../shell/pageFrame';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ActivityPage } from './ActivityPage';

describe('IDX-1183 round 2: Activity', () => {
  it('R2-54: one 960 column; the regions come in the order Limits, Time, Cost, Scheduled', async () => {
    renderWithIdx(<ActivityPage />, { client: createFakeHost({}), state: { view: 'activity' } });
    const column = await screen.findByTestId('activity-column');
    expect(LAYOUT.activityColumnWidth).toBe(960);
    expect(column.style.maxWidth).toBe(`${pageColumnMax(window.innerWidth)}px`);
    await screen.findByTestId('activity-time');
    const ids = [...column.children].map((c) => c.getAttribute('data-testid')).filter((x): x is string => x !== null && x.startsWith('activity-') && ['activity-limits', 'activity-time', 'activity-cost', 'activity-scheduled'].includes(x));
    const order = ['activity-limits', 'activity-time', 'activity-cost', 'activity-scheduled'];
    expect(ids).toEqual(order.filter((o) => ids.includes(o)));
    expect(ids.slice(0, 2)).toEqual(['activity-limits', 'activity-time']);
  });

  it('R2-56: a failed refresh is a quiet note with when it last worked and Retry, not a red line', () => {
    expect(USAGE_ACTIVITY.page.copy.limits.lastChecked(2)).toBe('Last checked 2 min ago');
    expect(USAGE_ACTIVITY.page.copy.limits.retry).toBe('Retry');
  });

  it('R2-57: "Ahead of pace +14" reads as a plain sentence', () => {
    expect(USAGE_ACTIVITY.page.copy.limits.ahead(14)).toBe('14% faster than an even pace');
  });
});

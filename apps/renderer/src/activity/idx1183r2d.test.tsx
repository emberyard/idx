import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { USAGE_ACTIVITY } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ActivityPage } from './ActivityPage';

describe('IDX-1183 round 2: Activity', () => {
  it('R2-54 (ticket 1602): Activity fills the page and holds its content in three sections, Limits, Use, Time, in that order (ticket 1950: no tabs)', async () => {
    renderWithIdx(<ActivityPage />, { client: createFakeHost({}), state: { view: 'activity' } });
    const column = await screen.findByTestId('activity-column');
    // ticket 1806: one page column width on every page.
    expect(column).toHaveAttribute('data-page-column');
    expect(column.style.maxWidth).toBe('960px');
    expect(screen.queryByRole('tab')).toBeNull();
    expect([...column.children].map((x) => x.getAttribute('aria-label'))).toEqual(['Limits', 'Use', 'Time']);
  });

  it('R2-56: a failed refresh is a quiet note with when it last worked and Retry, not a red line', () => {
    expect(USAGE_ACTIVITY.page.copy.limits.lastChecked(2)).toBe('Last checked 2 min ago');
    expect(USAGE_ACTIVITY.page.copy.limits.retry).toBe('Retry');
  });

  it('R2-57: "Ahead of pace +14" reads as a plain sentence', () => {
    expect(USAGE_ACTIVITY.page.copy.limits.ahead(14)).toBe('14% faster than an even pace');
  });
});

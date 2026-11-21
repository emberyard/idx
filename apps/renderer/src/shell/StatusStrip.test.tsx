import { STATUS_STRIP } from '#config';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useAccountMeta } from '../accounts/meta';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { StatusStrip } from './StatusStrip';

const now = Date.now();
const prof = (id: string) => makeProfile({ id, label: id, provider: 'claude', kind: 'claude-subscription' });
const use = (id: string, pct: number) => ({ accountId: id, current: 'seven_day', updatedAt: now, windows: [{ id: 'seven_day', percent: pct, resetsAt: now + 3_600_000 }] });

describe('the window status strip', () => {
  it('says what waits and runs, and shows one meter per account with plan limits (near limit and reached marked)', () => {
    useAccountMeta.setState({ usage: { a: use('a', 40), b: use('b', 90), c: use('c', 100) } as never });
    renderWithIdx(<StatusStrip />, { state: {
      profiles: [prof('a'), prof('b'), prof('c')], projects: { p: makeProject({ id: 'p' }) },
      sessions: { s: makeSession({ id: 's', projectId: 'p', status: 'working' }) },
      draft: { model: null, mode: 'ask', profileId: 'b' },
    } });
    expect(screen.getByTestId('status-strip')).toHaveTextContent(STATUS_STRIP.working(1));
    const meters = document.querySelectorAll('[data-status-meter]');
    expect(meters[0]?.getAttribute('data-status-meter')).toBe('b'); // the focused account first
    expect(document.querySelector('[data-status-meter="b"]')).toHaveAttribute('data-state', 'near');
    expect(document.querySelector('[data-status-meter="c"]')).toHaveAttribute('data-state', 'reached');
    expect(document.querySelector('[data-status-meter="a"]')).toHaveTextContent(STATUS_STRIP.left(60));
  });
});

import { STATUS_STRIP } from '#config';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useAccountMeta } from '../accounts/meta';
import { makeAttention, makeProfile, makeProject, makeSession } from '../test/fixtures';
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
    expect(document.querySelector('[data-status-meter="a"]')).toHaveTextContent('60%');
  });

  it('design v5: the needs-you part is amber only while someone needs you; the working part stays quiet', () => {
    useAccountMeta.setState({ usage: {} as never });
    const waiting = renderWithIdx(<StatusStrip />, { state: {
      profiles: [prof('a')], projects: { p: makeProject({ id: 'p' }) },
      sessions: { s: makeSession({ id: 's', projectId: 'p', status: 'working' }), w: makeSession({ id: 'w', projectId: 'p', status: 'needs_you' }) },
      attention: [makeAttention({ sessionId: 'w', projectId: 'p', kind: 'question', since: now })],
    } });
    expect(document.querySelector('[data-needs]')).toHaveTextContent(STATUS_STRIP.needs(1));
    expect(document.querySelector('[data-needs]')?.className).toContain('text-attn-text');
    expect(document.querySelector('[data-working]')).toHaveTextContent(STATUS_STRIP.working(1));
    expect(document.querySelector('[data-working]')?.className ?? '').not.toContain('attn');
    waiting.unmount();
    renderWithIdx(<StatusStrip />, { state: { profiles: [prof('a')], projects: { p: makeProject({ id: 'p' }) }, sessions: { s: makeSession({ id: 's', projectId: 'p', status: 'working' }) } } });
    expect(document.querySelector('[data-needs]')).toBeNull();
    expect(screen.getByTestId('status-strip')).toHaveTextContent(STATUS_STRIP.working(1));
  });

  it('design v5: one compact meter per plan account (mark, 44 px bar, % left in mono); a pay-per-use account has none', () => {
    useAccountMeta.setState({ usage: { a: use('a', 74), pay: { accountId: 'pay', updatedAt: now, windows: [] } } as never });
    renderWithIdx(<StatusStrip />, { state: { profiles: [prof('a'), makeProfile({ id: 'pay', label: 'pay', provider: 'gemini', kind: 'gemini-default' })], projects: { p: makeProject({ id: 'p' }) }, sessions: {} } });
    const meters = document.querySelectorAll('[data-status-meter]');
    expect(meters).toHaveLength(1);
    expect(meters[0]).toHaveTextContent('26%');
    expect(meters[0]?.querySelector('.font-mono')).not.toBeNull();
    expect(meters[0]?.innerHTML).toContain('w-11');
  });
});

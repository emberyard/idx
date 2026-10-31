import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { HEALTH } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { TimelineView, timelineLine } from '../details/TimelineView';
import { LogHealth } from './LogHealth';
import { showHealthNotice } from '../obs/healthNotice';
import { useToasts } from '../ui';

const C = HEALTH.copy;
const NOW = Date.now();

describe('Log health (ticket 521)', () => {
  it('lists grouped messages with counts and the plain explanation, and asks again for the day', async () => {
    const summary = vi.fn((p: { window: 'hour' | 'day' }) => ({
      window: p.window, now: NOW,
      groups: p.window === 'hour'
        ? [{ level: 'warn', message: 'files watcher failed: EMFILE', count: 687, firstTs: NOW - 50 * 60_000, lastTs: NOW - 60_000, explanation: 'The Mac ran out of open-file slots.' }]
        : [],
    }));
    renderWithIdx(<LogHealth />, { client: createFakeHost({ 'health.summary': summary as never }) });
    await screen.findByText('files watcher failed: EMFILE');
    expect(screen.getByText(C.count(687))).toBeTruthy();
    expect(screen.getByText(C.levelWarn)).toBeTruthy();
    expect(screen.getByText(/open-file slots/)).toBeTruthy();
    await userEvent.click(screen.getByRole('radio', { name: C.day }));
    await screen.findByText(C.empty.day);
    expect(summary).toHaveBeenLastCalledWith({ window: 'day' });
  });
});

describe('Timeline (ticket 521)', () => {
  it('says each event in words from names and times only', () => {
    expect(timelineLine({ ts: 1, kind: 'tool_failure', subject: 'Bash' })).toBe('Tool failed · Bash');
    expect(timelineLine({ ts: 1, kind: 'approval', subject: 'Edit', outcome: 'allow' })).toBe('Approval asked · Edit · allowed');
    expect(timelineLine({ ts: 1, kind: 'approval', subject: 'Edit', outcome: 'pending' })).toBe(`Approval asked · Edit · ${C.pending}`);
    expect(timelineLine({ ts: 1, kind: 'wait', durationMs: 125_000 })).toBe('Waited for you · 2m 5s');
  });

  it('renders the host events in order, or the empty line', async () => {
    const events = [{ ts: NOW - 5000, kind: 'start' }, { ts: NOW - 4000, kind: 'turn' }, { ts: NOW - 1000, kind: 'tool_failure', subject: 'Bash' }];
    const { unmount } = renderWithIdx(<TimelineView sessionId="s1" />, { client: createFakeHost({ 'session.timeline': () => ({ sessionId: 's1', events, truncated: false }) as never }) });
    await waitFor(() => expect(document.querySelectorAll('[data-timeline-kind]').length).toBe(3));
    expect([...document.querySelectorAll('[data-timeline-kind]')].map((e) => e.getAttribute('data-timeline-kind'))).toEqual(['start', 'turn', 'tool_failure']);
    unmount();
    renderWithIdx(<TimelineView sessionId="s2" />, { client: createFakeHost({ 'session.timeline': () => ({ sessionId: 's2', events: [], truncated: false }) as never }) });
    await screen.findByText(C.timelineEmpty);
  });
});

describe('health notice (ticket 521)', () => {
  it('raises one toast with the explanation and a link to the panel, only in a focused window', () => {
    useToasts.setState({ items: [] });
    const open = vi.fn();
    const focus = vi.spyOn(document, 'hasFocus');
    focus.mockReturnValue(false);
    showHealthNotice({ level: 'warn', message: 'watch failed', count: 30, explanation: 'Out of file slots.' }, open);
    expect(useToasts.getState().items).toHaveLength(0);
    focus.mockReturnValue(true);
    showHealthNotice({ level: 'warn', message: 'watch failed', count: 30, explanation: 'Out of file slots.' }, open);
    const [t] = useToasts.getState().items;
    expect(t).toMatchObject({ title: C.noticeTitle(30), description: 'Out of file slots.', tone: 'warning' });
    t!.action!.onClick();
    expect(open).toHaveBeenCalled();
    focus.mockRestore();
  });
});

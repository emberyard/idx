import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RESTART_RESUME } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CutOffLine } from '../sidebar/CutOffLine';
import { Sidebar } from '../sidebar/Sidebar';
import { InboxPage } from './InboxPage';
import { CutOffCard } from './CutOffCard';
import { cutOffRows, outcomeText } from './cutOff';

// ticket 1765: one list of the main chats a restart cut off: Home card rows, Continue where it did not carry on, Dismiss, and the one sidebar line.
const C = RESTART_RESUME.cutOff;
const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', quick: false }) };
const mark = (o: Record<string, unknown> = {}) => ({ at: 1, was: 'working' as const, ...o });
const sessions = () => ({
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Carried chat', status: 'working' }),
  b: makeSession({ id: 'b', projectId: 'p1', title: 'Waiting chat', status: 'needs_you', restartInterrupt: mark({ was: 'waiting' }) }),
  c: makeSession({ id: 'c', projectId: 'p1', title: 'Held chat', restartInterrupt: mark({ held: 'limit' }) }),
  d: makeSession({ id: 'd', projectId: 'p1', title: 'Settled chat' }), // answered again: no mark, not carried on by itself
});
const list = { at: new Date(2026, 11, 16, 19, 42).getTime(), items: [
  { sessionId: 'a', was: 'working', outcome: 'carried' }, { sessionId: 'b', was: 'waiting', outcome: 'asking' },
  { sessionId: 'c', was: 'working', outcome: 'held', held: 'limit' }, { sessionId: 'd', was: 'working', outcome: 'held', held: 'off' },
] };
const host = (over: Record<string, unknown> = {}) => createFakeHost({ 'restart.cutOff': () => list, ...over } as never);

describe('ticket 1765: cutOffRows', () => {
  it('keeps carried on, reads the rest from the chat now, leaves out a settled chat and an archived one', () => {
    const s = sessions();
    expect(cutOffRows(list.items as never, { ...s, e: makeSession({ id: 'e', projectId: 'p1', archived: true }) }).map((r) => [r.sessionId, r.outcome])).toEqual([['a', 'carried'], ['b', 'asking'], ['c', 'held']]);
    expect(outcomeText({ outcome: 'held', held: 'limit' })).toBe(C.outcome.held(C.reasons.limit!));
  });
});

describe('ticket 1765: the Home card', () => {
  it('one row per chat with what happened; Continue only where it did not carry on; open goes to the chat', async () => {
    const { user, store } = renderWithIdx(<CutOffCard />, { client: host(), state: { projects, sessions: sessions() } });
    await waitFor(() => expect(screen.getByTestId('cutoff-card')).toBeInTheDocument());
    const rows = screen.getAllByTestId('cutoff-row');
    expect(rows.map((r) => [r.getAttribute('data-session'), r.getAttribute('data-outcome')])).toEqual([['a', 'carried'], ['b', 'asking'], ['c', 'held']]);
    expect(screen.getByTestId('cutoff-time')).toHaveTextContent('19:42');
    expect(rows.map((r) => r.querySelector('[data-testid="cutoff-continue"]') !== null)).toEqual([false, false, true]);
    await user.click(rows[0]!.querySelector('[data-testid="cutoff-open"]')!);
    expect(store.getState().activeProjectId).toBe('p1');
  });

  it('Continue calls the chat Continue; Dismiss removes one row, Dismiss all the card, and the host is told', async () => {
    const h = host();
    const { user } = renderWithIdx(<CutOffCard />, { client: h, state: { projects, sessions: sessions() } });
    await waitFor(() => expect(screen.getAllByTestId('cutoff-row')).toHaveLength(3));
    await user.click(screen.getByTestId('cutoff-continue'));
    expect(h.calls.some((c) => c.method === 'session.continueAfterRestart')).toBe(true);
    await user.click(screen.getAllByTestId('cutoff-dismiss')[0]!);
    expect(screen.getAllByTestId('cutoff-row')).toHaveLength(2);
    expect(h.calls.filter((c) => c.method === 'restart.cutOffDismiss').at(-1)?.params).toEqual({ sessionId: 'a' });
    await user.click(screen.getByTestId('cutoff-dismiss-all'));
    expect(screen.queryByTestId('cutoff-card')).toBeNull();
    expect(h.calls.filter((c) => c.method === 'restart.cutOffDismiss').at(-1)?.params).toEqual({});
  });

  it('a row leaves when its chat is answered again, and the card goes when it is empty', async () => {
    const { store } = renderWithIdx(<CutOffCard />, { client: host(), state: { projects, sessions: sessions() } });
    await waitFor(() => expect(screen.getAllByTestId('cutoff-row')).toHaveLength(3));
    act(() => { store.setState((s) => ({ sessions: { ...s.sessions, c: { ...s.sessions.c!, restartInterrupt: undefined } } })); });
    expect(screen.getAllByTestId('cutoff-row').map((r) => r.getAttribute('data-session'))).toEqual(['a', 'b']);
  });

  it('nothing renders for an empty list', async () => {
    renderWithIdx(<CutOffCard />, { client: createFakeHost(), state: { projects, sessions: sessions() } });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('cutoff-card')).toBeNull();
  });
});

describe('ticket 1765: the sidebar line', () => {
  it('says how many chats were cut off, opens Home on a click, and is absent when the list is empty', async () => {
    const { user, store } = renderWithIdx(<CutOffLine />, { client: host(), state: { projects, sessions: sessions() } });
    await waitFor(() => expect(screen.getByTestId('cutoff-line')).toHaveTextContent(C.line(3)));
    await user.click(screen.getByTestId('cutoff-line'));
    expect(store.getState().view).toBe('home');
  });
  it('shows nothing with an empty list', async () => {
    renderWithIdx(<CutOffLine />, { client: createFakeHost(), state: { projects, sessions: sessions() } });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('cutoff-line')).toBeNull();
  });
});

describe('ticket 1765: where it sits', () => {
  it('the card is at the top of Home and the one line is in the sidebar under Next up, not a section', async () => {
    const st = { projects, sessions: sessions(), view: 'home' as const, connection: 'open' as const, windowProjectIds: ['p1'] };
    const page = renderWithIdx(<InboxPage />, { client: host(), state: st });
    await waitFor(() => expect(screen.getByTestId('cutoff-card')).toBeInTheDocument());
    page.unmount();
    renderWithIdx(<Sidebar />, { client: host(), state: st });
    await waitFor(() => expect(screen.getByTestId('cutoff-line')).toBeInTheDocument());
    expect(screen.getByTestId('cutoff-line-wrap').closest('[data-sidebar-section]')).toBeNull();
  });

describe('ticket 1765: helpers and jobs cut off', () => {
  const withTasks = { at: list.at, items: [
    { sessionId: 'c', was: 'working', outcome: 'held', held: 'limit', tasks: [{ name: 'Explore tests', kind: 'helper' }, { name: 'npm run build', kind: 'job' }] },
    { sessionId: 'a', was: 'working', outcome: 'carried' },
  ] };
  it('a row names its cut-off helpers and jobs in plain words (jobs Ended, never Done), only where there are some', async () => {
    renderWithIdx(<CutOffCard />, { client: host({ 'restart.cutOff': () => withTasks }), state: { projects, sessions: sessions() } });
    await waitFor(() => expect(screen.getAllByTestId('cutoff-row')).toHaveLength(2));
    const rows = screen.getAllByTestId('cutoff-row');
    const lines = rows[0]!.querySelectorAll('[data-testid="cutoff-tasks"]');
    expect([...lines].map((l) => l.textContent)).toEqual([C.tasks.helpers(['Explore tests'], 0), C.tasks.jobs(['npm run build'], 0)]);
    expect(rows[0]!.textContent).not.toMatch(/done/i);
    expect(rows[0]!.querySelector('[data-testid="cutoff-continue"]')).not.toBeNull();
    expect(rows[1]!.querySelector('[data-testid="cutoff-tasks"]')).toBeNull();
  });
});
});

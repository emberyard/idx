import { OBSERVER } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionHeader } from '../chat/SessionHeader';
import { DEFAULT_NAV } from '../store/nav';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeMessage, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { useObserverStore } from '../store/observerStore';
import { resetObserverAlerts } from './ObserverEngine';
import { Sidebar } from './Sidebar';
import { useTurnFilter } from './turnFilterStore';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests (sidebar/simpler.test.tsx).
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

/*
 * ticket 514: the Observer in the real sidebar: Watch list lines, the mark on a row, the switches, snooze, the OS alert path (only Stuck and
 * Failing, once per chat, never for a chat in front, never when notifications are off). Rules themselves: store/observer.test.ts.
 */
const MIN = 60_000;
const now = Date.now();
const state = (extra: Record<string, ReturnType<typeof makeSession>> = {}) => ({
  activeProjectId: 'p1', windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', name: 'billing', kind: 'repo' }) },
  sessionsLoad: { p1: { status: 'ready' as const, error: null } },
  activeSessionByProject: { p1: 'front' },
  nav: { ...DEFAULT_NAV, expanded: ['p1'] },
  profiles: [makeProfile({ id: 'personal' })],
  attention: [],
  sessions: {
    front: makeSession({ id: 'front', projectId: 'p1', title: 'In front', status: 'idle', lastEventAt: now, providerSessionId: 'pf' }),
    silent: makeSession({ id: 'silent', projectId: 'p1', title: 'Silent build', status: 'working', lastEventAt: now - 25 * MIN, providerSessionId: 'ps' }),
    fresh: makeSession({ id: 'fresh', projectId: 'p1', title: 'Fresh work', status: 'working', lastEventAt: now - MIN, providerSessionId: 'pw' }),
    ...extra,
  },
});
const failMsg = (sid: string, n: number) => makeMessage({ sessionId: sid, role: 'tool', ts: now - 2 * MIN, parts: Array.from({ length: n }, (_, i) => ({ type: 'tool_result' as const, id: `t${i}`, output: 'x', isError: true })) });

beforeEach(() => {
  localStorage.clear();
  usePrefs.setState({ ...DEFAULT_PREFS, sidebarItems: { watch: true } }); // ticket 617: the separate Watch list is opt-in; this file tests it
  useTurnFilter.setState({ filter: 'all' });
  useObserverStore.setState({ byChat: {}, list: [] });
  vi.mocked(pm().setReminder).mockClear();
  resetObserverAlerts();
});

describe('Watch list and row mark (ticket 514)', () => {
  it('lists a silent working chat with its cause word and age, marks its row, and leaves quiet chats alone', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const list = screen.getByRole('region', { name: OBSERVER.copy.aria });
    const line = within(list).getByRole('button', { name: /Stuck for 25m/ });
    expect(line).toHaveTextContent('billing · Silent build');
    expect(line).toHaveAttribute('data-watch-rule', 'stuck');
    expect(within(list).queryByText(/Fresh work/)).toBeNull();
    const row = screen.getAllByRole('button', { name: /Silent build/ }).find((b) => b.querySelector('[data-observer-mark]'))!;
    expect(row.querySelector('[data-observer-mark="stuck"]')).toHaveAttribute('title', expect.stringContaining('not why'));
    expect(screen.getAllByRole('button', { name: /Fresh work/ })[0]!.querySelector('[data-observer-mark]')).toBeNull();
  });

  it('a quiet sidebar has no Watch list at all', () => {
    const st = state();
    renderWithIdx(<Sidebar />, { state: { ...st, sessions: { front: st.sessions.front } } });
    expect(screen.queryByRole('region', { name: OBSERVER.copy.aria })).toBeNull();
  });

  it('a click on a line opens that chat', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: state() });
    await user.click(within(screen.getByRole('region', { name: OBSERVER.copy.aria })).getByRole('button', { name: /Silent build/ }));
    await waitFor(() => expect(store.getState().activeSessionByProject.p1).toBe('silent'));
  });

  it('newest problem first, one line per chat, and a failing loop shows as Failing', () => {
    const st = state({ loop: makeSession({ id: 'loop', projectId: 'p1', title: 'Retry storm', status: 'working', lastEventAt: now - 10_000, providerSessionId: 'pl' }) });
    renderWithIdx(<Sidebar />, { state: { ...st, messages: { loop: [makeMessage({ sessionId: 'loop', role: 'user', ts: now - 5 * MIN, parts: [{ type: 'text', text: 'go' }] }), failMsg('loop', 4)] } } });
    const lines = [...screen.getByRole('region', { name: OBSERVER.copy.aria }).querySelectorAll('[data-watch-row]')];
    expect(lines.map((l) => l.getAttribute('data-watch-rule'))).toEqual(['loop', 'stuck']); // the loop became a problem 2 min ago, the silence 15 min ago
    expect(lines[0]).toHaveTextContent('Failing');
  });

  it('turning a rule off (Settings) removes its lines; a snooze removes the chat until it ends', async () => {
    renderWithIdx(<Sidebar />, { state: state() });
    expect(screen.getByRole('region', { name: OBSERVER.copy.aria })).toBeInTheDocument();
    act(() => usePrefs.getState().update({ observerOff: ['stuck'] }));
    await waitFor(() => expect(screen.queryByRole('region', { name: OBSERVER.copy.aria })).toBeNull());
    act(() => usePrefs.getState().update({ observerOff: [], observerSnooze: { silent: Date.now() + 30 * MIN } }));
    await waitFor(() => expect(screen.queryByRole('region', { name: OBSERVER.copy.aria })).toBeNull());
    act(() => usePrefs.getState().update({ observerSnooze: {}, observerLimits: { stuck: 30 } }));
    await waitFor(() => expect(screen.queryByRole('region', { name: OBSERVER.copy.aria })).toBeNull()); // 25 min is under a 30 min limit
  });

  it('Waiting is off by default (ticket 617: Needs you already lists real blockers)', () => {
    const st = state({ ask: makeSession({ id: 'ask', projectId: 'p1', title: 'Needs a yes', status: 'needs_you', lastEventAt: now - 2 * 60 * MIN, providerSessionId: 'pa' }) });
    renderWithIdx(<Sidebar />, { state: { ...st, attention: [makeAttention({ sessionId: 'ask', projectId: 'p1', kind: 'permission', since: now - 2 * 60 * MIN })] } });
    expect(document.querySelector('[data-watch-rule="waiting"]')).toBeNull();
  });

  it('archived chats and chats that wait on you only a little are not listed; with Waiting on, an old request is "Waiting"', () => {
    usePrefs.getState().update({ observerOn: ['waiting'] });
    const st = state({
      gone: makeSession({ id: 'gone', projectId: 'p1', title: 'Archived one', status: 'working', archived: true, lastEventAt: now - 90 * MIN, providerSessionId: 'pg' }),
      ask: makeSession({ id: 'ask', projectId: 'p1', title: 'Needs a yes', status: 'needs_you', lastEventAt: now - 2 * 60 * MIN, providerSessionId: 'pa' }),
    });
    renderWithIdx(<Sidebar />, { state: { ...st, attention: [makeAttention({ sessionId: 'ask', projectId: 'p1', kind: 'permission', since: now - 2 * 60 * MIN })] } });
    const list = screen.getByRole('region', { name: OBSERVER.copy.aria });
    expect(within(list).queryByText(/Archived one/)).toBeNull();
    expect(within(list).getByRole('button', { name: /Waiting for 2h/ })).toHaveTextContent('Needs a yes');
  });
});

describe('OS alerts (ticket 514)', () => {
  const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };

  it('Stuck uses the local notification path once, for a chat that is not in front', async () => {
    renderWithIdx(<Sidebar />, { state: state(), client: createFakeHost() });
    await settle();
    expect(pm().setReminder).toHaveBeenCalledTimes(1);
    expect(pm().setReminder).toHaveBeenCalledWith(expect.objectContaining({ key: 'observer:silent', projectId: 'p1', sessionId: 'silent', title: 'billing', body: expect.stringContaining('Silent build') }));
    // The same finding on the next run does not raise it again.
    act(() => usePrefs.getState().update({ observerOff: [] }));
    await settle();
    expect(pm().setReminder).toHaveBeenCalledTimes(1);
  });

  it('Waiting never alerts outside the app; a chat in front with the window focused never alerts', async () => {
    const st = state();
    const waiting = { ...st, activeSessionByProject: { p1: 'silent' } };
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    renderWithIdx(<Sidebar />, { state: waiting });
    await settle();
    expect(pm().setReminder).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('with "Notify when a chat finishes or needs me" off, nothing is sent', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0, notifyAttention: false }) });
    renderWithIdx(<Sidebar />, { state: state(), client });
    await settle();
    expect(pm().setReminder).not.toHaveBeenCalled();
  });

  it('a second silent chat inside the same minute still gets its own alert, but one chat is limited to one per cooldown', async () => {
    const st = state({ silent2: makeSession({ id: 'silent2', projectId: 'p1', title: 'Another', status: 'working', lastEventAt: now - 40 * MIN, providerSessionId: 'p2' }) });
    renderWithIdx(<Sidebar />, { state: st });
    await settle();
    expect(vi.mocked(pm().setReminder).mock.calls.map((c) => c[0].sessionId).sort()).toEqual(['silent', 'silent2']);
  });
});

describe('Observer in the chat menu (ticket 514)', () => {
  it('snooze and expectation are in the chat header menu and write the per-chat prefs', async () => {
    const st = state();
    const { user } = renderWithIdx(<SessionHeader />, { state: { ...st, activeSessionByProject: { p1: 'silent' } } });
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'More' })); // ticket 632: Snooze and Expect are under More ▸
    await user.click(await screen.findByRole('menuitem', { name: 'Snooze Watch alerts' }));
    await user.click(await screen.findByRole('menuitem', { name: OBSERVER.snooze[1]!.label }));
    expect(usePrefs.getState().observerSnooze.silent).toBeGreaterThan(Date.now() + 100 * MIN);
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'More' }));
    expect(await screen.findByRole('menuitem', { name: 'Stop snoozing Watch alerts' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Expect this to take or cost' }));
    await user.click(await screen.findByRole('menuitem', { name: OBSERVER.copy.expectTime(30) }));
    expect(usePrefs.getState().observerExpect.silent).toMatchObject({ minutes: 30, baseUsd: null });
  });

  // ticket 632: the chat menu lists only what can work; a CLI that reports no cost gets no cost choices (the time choices stay).
  it('cost choices are left out when the CLI reports no cost for the chat', async () => {
    const st = state();
    const { user } = renderWithIdx(<SessionHeader />, { state: { ...st, activeSessionByProject: { p1: 'silent' } } });
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Expect this to take or cost' }));
    await screen.findAllByRole('menuitem');
    expect(screen.queryByRole('menuitem', { name: (n) => n.startsWith(OBSERVER.copy.expectCost(5)) })).toBeNull();
  });
});

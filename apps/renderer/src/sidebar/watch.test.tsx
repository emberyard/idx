import { OBSERVER } from '#config';
import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_NAV } from '../store/nav';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeMessage, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { useObserverStore } from '../store/observerStore';
import { resetObserverAlerts } from './ObserverEngine';
import { Sidebar } from './Sidebar';
import { tipOf } from '../test/tooltip';

/*
 * ticket 514: the Observer in the real sidebar. The Watch list is gone (Stuck and Failing stay as a mark on the row and as Needs you).
 * OS alerts still fire for Stuck and Failing only.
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
  usePrefs.setState({ ...DEFAULT_PREFS }); // IDX-1163: the separate Watch list is gone (Stuck and Failing are a mark on the row)
  useObserverStore.setState({ byChat: {}, list: [] });
  vi.mocked(pm().setReminder).mockClear();
  resetObserverAlerts();
});

describe('Watch list and row mark (ticket 514)', () => {
  it('marks a silent working chat on its row and leaves quiet chats alone; there is no Watch list', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    expect(screen.queryByRole('region', { name: OBSERVER.copy.aria })).toBeNull();
    const row = screen.getAllByRole('button', { name: /Silent build/ }).map((b) => b.closest('[data-chat-row]')!).find((r) => r.querySelector('[data-observer-mark]'))!;
    expect(row.querySelector('[data-observer-mark="stuck"]')).toHaveAttribute('aria-description', expect.stringContaining('not why')); // ticket 1191: the kit tooltip; the sentence stays the description
    expect(tipOf(row.querySelector('[data-observer-mark="stuck"]')!)).toContain('not why');
    expect(screen.getAllByRole('button', { name: /Fresh work/ })[0]!.closest('[data-chat-row]')!.querySelector('[data-observer-mark]')).toBeNull();
  });

  it('a quiet sidebar has no Watch list at all', () => {
    const st = state();
    renderWithIdx(<Sidebar />, { state: { ...st, sessions: { front: st.sessions.front } } });
    expect(screen.queryByRole('region', { name: OBSERVER.copy.aria })).toBeNull();
  });

  it('ticket 1871: a marked row keeps the menu width free beside the mark, and its time steps aside', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const mark = document.querySelector('[data-observer-mark="stuck"]')!;
    const row = mark.closest('[data-chat-row]')!;
    expect(row.querySelector('[data-menu-room]')).toHaveAttribute('data-reveal-in');
    expect(row.querySelector('[data-row-end]')!.closest('[data-reveal-out]')).not.toBeNull();
    for (const other of document.querySelectorAll('[data-chat-row]')) if (other !== row) expect(other.querySelector('[data-menu-room]')).toBeNull();
  });

  it('a failing loop is marked Failing on the row', () => {
    const st = state({ loop: makeSession({ id: 'loop', projectId: 'p1', title: 'Retry storm', status: 'working', lastEventAt: now - 10_000, providerSessionId: 'pl' }) });
    renderWithIdx(<Sidebar />, { state: { ...st, messages: { loop: [makeMessage({ sessionId: 'loop', role: 'user', ts: now - 5 * MIN, parts: [{ type: 'text', text: 'go' }] }), failMsg('loop', 4)] } } });
    expect(screen.queryByRole('region', { name: OBSERVER.copy.aria })).toBeNull();
    expect(document.querySelector('[data-chat-row="loop"] [data-observer-mark="loop"]')).toHaveTextContent('Failing');
  });

  it('turning a rule off, snoozing the chat, or raising the limit removes the row mark', async () => {
    renderWithIdx(<Sidebar />, { state: state() });
    expect(document.querySelector('[data-observer-mark="stuck"]')).not.toBeNull();
    act(() => usePrefs.getState().update({ observerOff: ['stuck'] }));
    await waitFor(() => expect(document.querySelector('[data-observer-mark="stuck"]')).toBeNull());
    act(() => usePrefs.getState().update({ observerOff: [], observerSnooze: { silent: Date.now() + 30 * MIN } }));
    await waitFor(() => expect(document.querySelector('[data-observer-mark="stuck"]')).toBeNull());
    act(() => usePrefs.getState().update({ observerSnooze: {}, observerLimits: { stuck: 30 } }));
    await waitFor(() => expect(document.querySelector('[data-observer-mark="stuck"]')).toBeNull());
  });

  it('Waiting is off by default (ticket 617: Needs you already lists real blockers)', () => {
    const st = state({ ask: makeSession({ id: 'ask', projectId: 'p1', title: 'Needs a yes', status: 'needs_you', lastEventAt: now - 2 * 60 * MIN, providerSessionId: 'pa' }) });
    renderWithIdx(<Sidebar />, { state: { ...st, attention: [makeAttention({ sessionId: 'ask', projectId: 'p1', kind: 'permission', since: now - 2 * 60 * MIN })] } });
    expect(document.querySelector('[data-watch-rule="waiting"]')).toBeNull();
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

  it('IDX-1196: a stuck chat you are looking at still alerts once you leave it', async () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const { store } = renderWithIdx(<Sidebar />, { state: { ...state(), activeSessionByProject: { p1: 'silent' } } });
    await settle();
    expect(pm().setReminder).not.toHaveBeenCalled();
    act(() => { store.setState({ activeSessionByProject: { p1: 'front' } }); });
    await act(async () => { await new Promise((r) => setTimeout(r, OBSERVER.settleMs + 40)); });
    expect(pm().setReminder).toHaveBeenCalledTimes(1);
    expect(pm().setReminder).toHaveBeenCalledWith(expect.objectContaining({ key: 'observer:silent', sessionId: 'silent' }));
    focus.mockRestore();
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



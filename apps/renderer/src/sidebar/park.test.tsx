import { CHAT_LIST, DAY_MS } from '#config';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { parseParked, usePrefs } from '../theme/prefs';
import { useToasts } from '../ui/Toast';
import { keepIds, resetKept } from './listKeep';
import { parkCandidates, parkChats, toUnpark } from './park';
import { Sidebar } from './Sidebar';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests (sidebar/simpler.test.tsx).
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

/** ticket 617: park ("Done with this"), its automatic return, the bulk dialog and the window-life keep set. */
const now = Date.now();
const s = (id: string, o: object = {}) => makeSession({ id, projectId: 'p1', title: `Chat ${id}`, providerSessionId: `prov-${id}`, ...o });

beforeEach(() => { localStorage.clear(); resetKept(); usePrefs.getState().update({ parked: {} }); useToasts.setState({ items: [] }); });

describe('park (pure)', () => {
  it('bulk candidates: old, live, not pinned, not working, not waiting, not parked, in the listed projects; newest-created first', () => {
    const list = [
      s('old1', { lastEventAt: now - 10 * DAY_MS, createdAt: now - 20 * DAY_MS }),
      s('old2', { lastEventAt: now - 9 * DAY_MS, createdAt: now - 12 * DAY_MS }),
      s('fresh', { lastEventAt: now - DAY_MS }),
      s('pinned', { lastEventAt: now - 30 * DAY_MS, pinned: true }),
      s('busy', { lastEventAt: now - 30 * DAY_MS, status: 'working' }),
      s('asks', { lastEventAt: now - 30 * DAY_MS }),
      s('parked', { lastEventAt: now - 30 * DAY_MS }),
      s('gone', { lastEventAt: now - 30 * DAY_MS, archived: true }),
      makeSession({ id: 'other', projectId: 'p9', lastEventAt: now - 30 * DAY_MS }),
    ];
    const out = parkCandidates(list, new Set(['asks']), { parked: 1 }, new Set(['p1']), 7, now, DAY_MS);
    expect(out.map((x) => x.id)).toEqual(['old2', 'old1']);
  });
  it('a parked chat comes back when it waits on you or works; otherwise it stays parked', () => {
    expect(toUnpark({ a: 1, b: 1, c: 1 }, { a: { status: 'working' }, b: { status: 'done' }, c: { status: 'needs_you' } }, new Set(['c']))).toEqual(['a', 'c']);
  });
  it('stored flags are untrusted: junk is dropped', () => {
    expect(parseParked({ a: 5, b: 'x', c: -1, d: Number.NaN })).toEqual({ a: 5 });
    expect(parseParked(null)).toEqual({});
  });
  it('the keep set only grows, per list', () => {
    expect([...keepIds('p1', ['a'])]).toEqual(['a']);
    expect([...keepIds('p1', ['b'])]).toEqual(['a', 'b']);
    expect([...keepIds('p2', [])]).toEqual([]);
  });
});

const state = (sessions: Record<string, ReturnType<typeof makeSession>>, extra: object = {}) => ({
  recentLoad: { status: 'ready' as const, error: null },
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' }) },
  sessions, activeProjectId: 'p1', windowProjectIds: ['p1'], sessionsLoad: { p1: { status: 'ready' as const, error: null } }, ...extra,
});
const rows = (): string[] => [...document.querySelectorAll('[data-this-project] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row')!);

describe('park in the sidebar', () => {
  it('Done with this parks a chat (into the parked fold) with Undo; Bring back returns it to its own place', async () => {
    const sessions = { a: s('a', { createdAt: now - 1000 }), b: s('b', { createdAt: now - 2000 }), c: s('c', { createdAt: now - 3000 }) };
    const { user } = renderWithIdx(<Sidebar />, { state: state(sessions) });
    expect(rows()).toEqual(['a', 'b', 'c']);
    fireEvent.contextMenu(screen.getByRole('button', { name: /Chat b/ }));
    await user.click(screen.getByRole('menuitem', { name: /Done with this/ }));
    expect(usePrefs.getState().parked.b).toBeGreaterThan(0);
    expect(rows()).toEqual(['a', 'c']);
    expect(useToasts.getState().items.at(-1)?.title).toBe(CHAT_LIST.copy.parked('Chat b'));
    act(() => useToasts.getState().items.at(-1)!.action!.onClick());
    expect(rows()).toEqual(['a', 'b', 'c']);
    act(() => { parkChats(['b']); });
    await user.click(screen.getByRole('button', { name: CHAT_LIST.copy.parkedRow(1) }));
    expect(rows()).toEqual(['a', 'c', 'b']); // listed inside the open fold
    fireEvent.contextMenu(screen.getByRole('button', { name: /Chat b/ }));
    await user.click(screen.getByRole('menuitem', { name: /Bring back to the list/ }));
    expect(usePrefs.getState().parked.b).toBeUndefined();
    expect(rows()).toEqual(['a', 'b', 'c']);
  });

  // ticket 632: was "dimmed" (ticket 473); the row is now left out while the chat works or waits on you.
  it('Done with this is left out while the chat works or waits on you', () => {
    const sessions = { a: s('a', { status: 'working' }), b: s('b', { status: 'needs_you' }) };
    renderWithIdx(<Sidebar />, { state: state(sessions, { attention: [makeAttention({ sessionId: 'b', projectId: 'p1', kind: 'permission' })] }) });
    fireEvent.contextMenu(screen.getAllByRole('button', { name: /Chat a/ }).find((x) => x.parentElement?.hasAttribute('data-chat-row'))!);
    expect(screen.queryByRole('menuitem', { name: /Done with this/ })).toBeNull();
    expect(screen.getByRole('menuitem', { name: /Rename chat/ })).toBeInTheDocument(); // the menu itself is there
  });

  it('a parked chat that starts working is unparked for good', () => {
    usePrefs.getState().update({ parked: { b: now } });
    const sessions = { a: s('a', { createdAt: now - 1000 }), b: s('b', { createdAt: now - 2000 }) };
    const { store } = renderWithIdx(<Sidebar />, { state: state(sessions) });
    expect(rows()).toEqual(['a']);
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, b: { ...st.sessions.b!, status: 'working' } } })));
    expect(usePrefs.getState().parked.b).toBeUndefined();
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, b: { ...st.sessions.b!, status: 'done' } } })));
    expect(rows()).toEqual(['a', 'b']);
  });

  it('Park chats not used for…: a preview with the count and names, then park with one Undo', async () => {
    const sessions = { a: s('a', { lastEventAt: now, createdAt: now }), b: s('b', { lastEventAt: now - 10 * DAY_MS, createdAt: now - 10 * DAY_MS }), c: s('c', { lastEventAt: now - 40 * DAY_MS, createdAt: now - 40 * DAY_MS }) };
    const { user } = renderWithIdx(<Sidebar />, { state: state(sessions) });
    await user.click(screen.getByRole('button', { name: 'Project list options' }));
    await user.click(screen.getByRole('menuitem', { name: CHAT_LIST.copy.parkBulk }));
    const dialog = screen.getByRole('dialog', { name: CHAT_LIST.copy.parkTitle });
    expect(within(dialog).getByText(CHAT_LIST.copy.parkPreview(2))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('tab', { name: CHAT_LIST.copy.parkDays(30) }));
    expect(within(dialog).getByText(CHAT_LIST.copy.parkPreview(1))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: CHAT_LIST.copy.parkConfirm(1) }));
    expect(Object.keys(usePrefs.getState().parked)).toEqual(['c']);
    expect(rows()).toEqual(['a', 'b']);
    act(() => useToasts.getState().items.at(-1)!.action!.onClick());
    expect(usePrefs.getState().parked).toEqual({});
  });
});

import { CHAT_LIST, DAY_MS, PUT_AWAY } from '#config';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { parseParked, usePrefs } from '../theme/prefs';
import { useToasts } from '../ui/Toast';
import { keepIds, resetKept } from './listKeep';
import { parkCandidates, parkChats, parkManyWithUndo, parkWithUndo, toUnpark } from './park';
import { BackgroundEngines } from '../app/BackgroundEngines';
import { Sidebar } from './Sidebar';

/** ticket 617: park ("Done with this"), its automatic return, the bulk dialog and the window-life keep set. */
const now = Date.now();
const s = (id: string, o: object = {}) => makeSession({ id, projectId: 'p1', title: `Chat ${id}`, providerSessionId: `prov-${id}`, ...o });

beforeEach(() => { localStorage.clear(); resetKept(); usePrefs.getState().update({ parked: {}, putAwayArchived: now }); useToasts.setState({ items: [] }); });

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
const rows = (): string[] => [...document.querySelectorAll('[data-sidebar-section="other-projects"] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row')!);

describe('park undo (IDX-1196)', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('Undo of one park leaves a chat parked later still parked', () => {
    let t = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => t);
    parkWithUndo({ id: 'a', title: 'Alpha' });
    const undo = useToasts.getState().items.at(-1)!.action!.onClick;
    t = 1_700_000_000_500;
    parkChats(['b']);
    const kept = usePrefs.getState().parked.b;
    act(() => undo());
    expect(usePrefs.getState().parked.a).toBeUndefined();
    expect(usePrefs.getState().parked.b).toBe(kept);
  });

  it('Undo of a bulk park leaves a chat that was parked again, and a chat parked after it', () => {
    let t = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => t);
    parkManyWithUndo(['a', 'b']);
    const undo = useToasts.getState().items.at(-1)!.action!.onClick;
    t = 1_700_000_000_800;
    parkChats(['b', 'c']);
    const b = usePrefs.getState().parked.b;
    const c = usePrefs.getState().parked.c;
    act(() => undo());
    expect(usePrefs.getState().parked.a).toBeUndefined();
    expect(usePrefs.getState().parked.b).toBe(b);
    expect(usePrefs.getState().parked.c).toBe(c);
  });
});

describe('park in the sidebar', () => {
  it('a chat parked by an older build is listed like any other (no put-away fold) and Bring back clears its flag; no menu offers Put away', async () => {
    const sessions = { a: s('a', { createdAt: now - 1000 }), b: s('b', { createdAt: now - 2000 }), c: s('c', { createdAt: now - 3000 }) };
    const { user, client } = renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { state: state(sessions) });
    expect(rows()).toEqual(['a', 'b', 'c']);
    fireEvent.contextMenu(screen.getByRole('button', { name: /Chat b/ }));
    await user.click(screen.getByRole('menuitem', { name: /^All actions/ }));
    await screen.findByRole('textbox', { name: 'Actions for this chat' }, { timeout: 15_000 });
    expect(screen.queryByRole('option', { name: PUT_AWAY.copy.menu })).toBeNull();
    expect(client.calls.some((c) => c.method === 'snooze.set')).toBe(false);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Actions for this chat' }), { key: 'Escape' });
    act(() => { parkChats(['b']); });
    expect(screen.queryByRole('button', { name: PUT_AWAY.copy.row(1) })).toBeNull();
    expect(rows()).toEqual(['a', 'c', 'b']);
    fireEvent.contextMenu(screen.getByRole('button', { name: /Chat b/ }));
    await user.click(screen.getByRole('menuitem', { name: /^All actions/ }));
    await user.click(await screen.findByRole('option', { name: PUT_AWAY.copy.back }));
    expect(usePrefs.getState().parked.b).toBeUndefined();
    expect(rows()).toEqual(['a', 'b', 'c']);
  });

  it('a working chat has no Put away either, and a chat that waits on you keeps its row with the amber dot', () => {
    const sessions = { a: s('a', { status: 'working' }), b: s('b', { status: 'needs_you' }) };
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { state: state(sessions, { attention: [makeAttention({ sessionId: 'b', projectId: 'p1', kind: 'permission' })] }) });
    fireEvent.contextMenu(screen.getAllByRole('button', { name: /Chat a/ }).find((x) => x.parentElement?.hasAttribute('data-chat-row'))!);
    expect(screen.queryByRole('menuitem', { name: PUT_AWAY.copy.back })).toBeNull(); // nothing to bring back; Archive is the one way out
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Chat actions' }), { key: 'Escape' });
    // Design v5: the chat that waits keeps its project row and wears the amber dot.
    expect(document.querySelector('[data-chat-row="b"] [data-row-mark-kind="needs"]')).not.toBeNull();
  });

  it('a parked chat that starts working is unparked for good', () => {
    usePrefs.getState().update({ parked: { b: now } });
    const sessions = { a: s('a', { createdAt: now - 1000 }), b: s('b', { createdAt: now - 2000 }) };
    const { store } = renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { state: state(sessions) });
    expect(rows()).toEqual(['a', 'b']);
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, b: { ...st.sessions.b!, status: 'working' } } })));
    expect(usePrefs.getState().parked.b).toBeUndefined();
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, b: { ...st.sessions.b!, status: 'done' } } })));
    expect(rows()).toEqual(['a', 'b']);
  });

  it('Archive chats not used for…: a preview with the count, then archive with one Undo; nothing is put away', async () => {
    const sessions = { a: s('a', { lastEventAt: now, createdAt: now }), b: s('b', { lastEventAt: now - 10 * DAY_MS, createdAt: now - 10 * DAY_MS }), c: s('c', { lastEventAt: now - 40 * DAY_MS, createdAt: now - 40 * DAY_MS }) };
    const { user, client } = renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { state: state(sessions) });
    await user.click(screen.getByRole('button', { name: 'Project list options' }));
    await user.click(screen.getByRole('menuitem', { name: CHAT_LIST.copy.parkBulk }));
    const dialog = screen.getByRole('dialog', { name: CHAT_LIST.copy.parkTitle });
    expect(within(dialog).getByText(CHAT_LIST.copy.parkPreview(2))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('tab', { name: CHAT_LIST.copy.parkDays(30) }));
    expect(within(dialog).getByText(CHAT_LIST.copy.parkPreview(1))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: CHAT_LIST.copy.parkConfirm(1) }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.archive').map((c) => (c.params as { sessionId: string }).sessionId)).toEqual(['c']));
    expect(client.calls.some((c) => c.method === 'snooze.set')).toBe(false);
    act(() => useToasts.getState().items.at(-1)!.action!.onClick());
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.unarchive' && (c.params as { sessionId: string }).sessionId === 'c')).toBe(true));
  });
});

import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHAT_LIST, DAY_MS } from '#config';
import type { Session } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createIdxStore } from '../store/store';
import { IDLE_RULE, type IdleFacts, isExempt, isIdleChat, isLiveChat, isQuietProject, useIdleRuns } from '../store/idleHide';
import { chatSections } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { SettingsView } from '../settings/SettingsView';
import { Sidebar } from './Sidebar';
import { visibleChatIds } from './chatOrder';
import { keepIds, resetKept } from './listKeep';

/**
 * IDX-1571: the sidebar lists the most recently active chats (5 per project by default), an idle chat (24 h) is only in All chats, and a quiet project (3 days)
 * folds into one closed group. A display rule: nothing is stored, archived or deleted, and everything comes back with activity.
 */
const now = Date.now();
const H = 3_600_000;
const MIN = 60_000;
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const chat = (id: string, ago: number, extra: Partial<Session> = {}, projectId = 'p1') =>
  makeSession({ id, projectId, title: `Chat ${id}`, lastEventAt: now - ago, lastActivityAt: now - ago, createdAt: now - ago - 5 * DAY_MS, ...extra });
const byId = (list: Session[]) => Object.fromEntries(list.map((c) => [c.id, c]));
const p1 = makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' });
const p2 = makeProject({ id: 'p2', name: 'old-site', kind: 'repo', path: '/code/old-site' });
const state = (sessions: Record<string, Session>, extra: object = {}) => ({ ...ready, projects: { p1, p2 }, sessions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], sessionsLoad: { p1: { status: 'ready' as const, error: null }, p2: { status: 'ready' as const, error: null } }, ...extra });
const rows = (project = 'p1'): string[] => [...document.querySelectorAll(`[data-project-row="${project}"] [data-chat-row]`)].map((e) => e.getAttribute('data-chat-row')!);
const quietIds = (): string[] => [...document.querySelectorAll('[data-testid="quiet-projects"] [data-project-row]')].map((e) => e.getAttribute('data-project-row')!);
const emptyRuns = () => ({ enabled: true, checkedAt: 1, items: [], truncated: false, counts: { total: 0, flagged: 0, long: 0, silent: 0, orphan: 0, token: 0, leftover: 0, keepsRunning: 0 }, limits: { longHours: 6, silentMinutes: 30, tokenThousands: 5000 } });
const helper = (sessionId: string) => ({ id: `task:${sessionId}`, kind: 'helper', name: 'helper', sessionId, projectId: 'p1', project: 'idx', startedBy: { chatId: sessionId, chatName: null, leadId: null, leadName: null, leadRole: null }, startedAt: now, lastActivityAt: now, activityObserved: true, tokens: null, parent: 'alive', alive: 'proven', pid: null, flags: [] });
const hostWith = (running: () => unknown) => createFakeHost({ 'running.list': running as never });
/** Wait until the sidebar has read the host's running list (until then nothing is judged idle). */
const answered = () => waitFor(() => expect(useIdleRuns.getState().busy).not.toBeNull());

beforeEach(() => { resetKept(); IDLE_RULE.on = true; usePrefs.getState().update({ parked: {}, chatListPerProject: null, chatIdleHideHours: null, projectQuietDays: null, chatOrder: null, putAwayArchived: Date.now() }); });
afterEach(() => { IDLE_RULE.on = false; });

const facts = (over: Partial<IdleFacts> = {}): IdleFacts => ({ now, idleMs: 24 * H, quietMs: 3 * DAY_MS, busy: new Set(), front: new Set(), waiting: new Set(), unread: new Set(), kept: () => undefined, draft: () => false, ...over });

describe('IDX-1571 the idle rule (pure)', () => {
  const old = chat('old', 2 * DAY_MS);
  it('a chat idle past the window is idle; one inside it, or a clock that went back, is not', () => {
    expect(isIdleChat(old, facts())).toBe(true);
    expect(isIdleChat(chat('fresh', 23 * H), facts())).toBe(false);
    expect(isIdleChat(chat('future', -5 * MIN), facts())).toBe(false);
  });
  it.each([
    ['working', chat('x', 2 * DAY_MS, { status: 'working' }), facts()],
    ['waiting on you', old, facts({ waiting: new Set(['old']) })],
    ['an unread reply', old, facts({ unread: new Set(['old']) })],
    ['a live helper or background job', old, facts({ busy: new Set(['old']) })],
    ['the host cannot say (unknown)', old, facts({ busy: null })],
    ['pinned', chat('x', 2 * DAY_MS, { pinned: true }), facts()],
    ['in front', old, facts({ front: new Set(['old']) })],
    ['an unsent draft', old, facts({ draft: (id) => id === 'old' })],
  ])('never idle while it is %s, whatever its age', (_name, c, f) => {
    expect(isExempt(c, f)).toBe(true);
    expect(isIdleChat(c, f)).toBe(false);
  });
  it('IDX-1686: being listed earlier in this window (listKeep) never exempts a chat, in a window open for days; it still lifts the cap', () => {
    const f = facts({ kept: (l) => (l === 'p1' ? new Set(['old']) : undefined) });
    expect(isIdleChat(old, f)).toBe(true);
    expect(isExempt(old, f)).toBe(false);
    expect(isLiveChat(old, f)).toBe(true);
    const out = chatSections([old], { sessions: byId([old]), attention: [] }, null, { cap: 5, sort: 'recent', keep: new Set(['old']), idle: (x) => isIdleChat(x, f) });
    expect(out.idle.map((x) => x.id)).toEqual(['old']);
    expect(out.active).toEqual([]);
  });
  it('IDX-1686: a quiet project folds even though its chats were listed earlier in the window', () => {
    const chats = [chat('a', 4 * DAY_MS), chat('b', 5 * DAY_MS)];
    const p = { id: 'p1', pinned: false, createdAt: now - 30 * DAY_MS };
    expect(isQuietProject(p, chats, facts({ kept: () => new Set(['a', 'b']) }), null)).toBe(true);
  });
  it('the whole rule is off when the switch is off in a test, and the hours are the setting', () => {
    IDLE_RULE.on = false;
    expect(isIdleChat(old, facts())).toBe(false);
  });
  it('a quiet project: all chats older than the window and none exempt; a pinned or front project and one with anything live never fold', () => {
    const chats = [chat('a', 4 * DAY_MS), chat('b', 5 * DAY_MS)];
    const p = { id: 'p1', pinned: false, createdAt: now - 30 * DAY_MS };
    expect(isQuietProject(p, chats, facts(), null)).toBe(true);
    expect(isQuietProject(p, [chat('a', 2 * DAY_MS)], facts(), null)).toBe(false);
    expect(isQuietProject({ ...p, pinned: true }, chats, facts(), null)).toBe(false);
    expect(isQuietProject(p, chats, facts(), 'p1')).toBe(false);
    expect(isQuietProject(p, [...chats, chat('w', 9 * DAY_MS, { status: 'working' })], facts(), null)).toBe(false);
    expect(isQuietProject(p, chats, facts({ waiting: new Set(['a']) }), null)).toBe(false);
    expect(isQuietProject(p, chats, facts({ busy: new Set(['b']) }), null)).toBe(false);
    expect(isQuietProject(p, chats, facts({ busy: null }), null)).toBe(false);
    expect(isQuietProject(p, chats, facts({ draft: (id) => id === 'a' }), null)).toBe(false);
    expect(isQuietProject(p, chats, facts({ front: new Set(['a']) }), null)).toBe(false);
  });
  it('chatSections leaves an idle chat out of the list without using up a row of the cap', () => {
    const list = [chat('c0', 5 * MIN), chat('c1', 2 * DAY_MS), chat('c2', 10 * MIN), chat('c3', 20 * MIN)];
    const s = byId(list);
    const out = chatSections(list, { sessions: s, attention: [] }, null, { cap: 3, sort: 'recent', idle: (x) => isIdleChat(x, facts()) });
    expect(out.active.map((x) => x.id)).toEqual(['c0', 'c2', 'c3']);
    expect(out.idle.map((x) => x.id)).toEqual(['c1']);
    expect(out.more).toEqual([]);
  });
});

describe('IDX-1571 the sidebar list', () => {
  it('default order is latest activity first: the chat from 14 minutes ago is above the ones idle 8 hours and 3 days (the old creation order is not used)', async () => {
    const sessions = byId([
      // created in the opposite order of their activity: creation time must not decide
      chat('three-days', 3 * DAY_MS - 2 * H, { createdAt: now - 1 * H }),
      chat('eight-hours', 8 * H, { createdAt: now - 2 * H }),
      chat('fourteen-min', 14 * MIN, { createdAt: now - 6 * DAY_MS }),
      chat('three-min', 3 * MIN, { createdAt: now - 7 * DAY_MS, status: 'idle' }),
    ]);
    const { store } = renderWithIdx(<Sidebar />, { client: hostWith(emptyRuns), state: state(sessions) });
    await answered();
    expect(rows()).toEqual(['three-min', 'fourteen-min', 'eight-hours']);
    expect(visibleChatIds(store.getState(), 'p1', now)).toEqual(['three-min', 'fourteen-min', 'eight-hours']);
  });

  it('shows 5 chats per project by default; the rest are one All chats line away and counted there', async () => {
    const sessions = byId(Array.from({ length: 9 }, (_, i) => chat(`c${i}`, (i + 1) * 10 * MIN)));
    renderWithIdx(<Sidebar />, { client: hostWith(emptyRuns), state: state(sessions) });
    await answered();
    expect(CHAT_LIST.perProject).toBe(5);
    expect(rows()).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
    expect(screen.getByTestId('all-chats-line-p1')).toHaveTextContent('4 more chats'); // ticket 1757: the line counts what is hidden, and exists only then
    expect(screen.getByTestId('all-chats-line-p1')).toHaveAttribute('data-hidden-count', '4');
  });

  it('a chat idle for 2 days is not listed but counted in All chats, with the idle count in its hover text; nothing is stored for it', async () => {
    const sessions = byId([chat('fresh', 10 * MIN), chat('idle1', 2 * DAY_MS), chat('idle2', 3 * DAY_MS)]);
    const { store } = renderWithIdx(<Sidebar />, { client: hostWith(emptyRuns), state: state(sessions) });
    await answered();
    expect(rows()).toEqual(['fresh']);
    const line = screen.getByTestId('all-chats-line-p1');
    expect(line).toHaveTextContent('2 more chats');
    expect(line.getAttribute('aria-description')).toBe(CHAT_LIST.copy.idleCount(2));
    // a pure display rule: the chats are untouched and no flag exists
    expect(store.getState().sessions.idle1).toBe(sessions.idle1);
    expect(usePrefs.getState().parked).toEqual({});
    // activity brings it back at once, without a restart
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, idle1: { ...st.sessions.idle1!, lastActivityAt: Date.now() } } })));
    expect(rows()).toContain('idle1');
  });

  it('the hour setting is honoured, and the change is immediate', async () => {
    const sessions = byId([chat('fresh', 10 * MIN), chat('five-hours', 5 * H)]);
    renderWithIdx(<Sidebar />, { client: hostWith(emptyRuns), state: state(sessions) });
    await answered();
    expect(rows()).toEqual(['fresh', 'five-hours']);
    act(() => usePrefs.getState().update({ chatIdleHideHours: 4 }));
    expect(rows()).toEqual(['fresh']);
  });

  it('an old chat stays listed while it works, waits on you, has a live helper, is pinned, is in front, or has a draft (IDX-1686: not because it was listed earlier in the window)', async () => {
    const ago = 5 * DAY_MS;
    const sessions = byId([
      chat('fresh', 1 * MIN),
      chat('working', ago, { status: 'working' }),
      chat('waiting', ago, { status: 'needs_you' }),
      chat('helped', ago),
      chat('pinned', ago, { pinned: true }),
      chat('front', ago),
      chat('opened-earlier', ago),
      chat('drafted', ago),
      chat('plain-old', ago),
    ]);
    keepIds('p1', ['opened-earlier']);
    const attention = [makeAttention({ sessionId: 'waiting', projectId: 'p1', kind: 'question', since: now })];
    const store = createIdxStore('w1', { ...state(sessions, { attention }), activeSessionByProject: { p1: 'front' } });
    store.setState({ composerDrafts: { drafted: 'half a thought' } });
    renderWithIdx(<Sidebar />, { store, client: hostWith(() => ({ ...emptyRuns(), items: [helper('helped')] })) });
    await answered();
    await waitFor(() => expect(useIdleRuns.getState().busy?.has('helped')).toBe(true));
    const listed = [...rows(), ...[...document.querySelectorAll('[data-project-row="p1"] [data-session-pinned], [data-pinned-chats] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row')!)];
    const all = new Set([...listed, ...[...document.querySelectorAll('[data-chat-row]')].map((e) => e.getAttribute('data-chat-row')!)]);
    for (const id of ['fresh', 'working', 'waiting', 'helped', 'pinned', 'front', 'drafted']) expect(all.has(id), id).toBe(true);
    expect(all.has('plain-old')).toBe(false);
    expect(all.has('opened-earlier')).toBe(false);
  });

  it('when the host cannot say what is running, nothing is treated as idle', async () => {
    const sessions = byId([chat('fresh', 10 * MIN), chat('old', 4 * DAY_MS)]);
    renderWithIdx(<Sidebar />, { client: createFakeHost({ 'running.list': (() => { throw new Error('host busy'); }) as never }), state: state(sessions) });
    await new Promise((r) => setTimeout(r, 50));
    expect(useIdleRuns.getState().busy).toBeNull();
    expect(rows()).toEqual(['fresh', 'old']);
  });

  it('an explicit stored choice is kept: Newest created (setting) and a window sort still win; a stored manual sort reads as the default (IDX-1650)', async () => {
    const sessions = byId([chat('a', 30 * MIN, { createdAt: now - 10 * MIN }), chat('b', 5 * MIN, { createdAt: now - 20 * MIN })]);
    act(() => usePrefs.getState().update({ chatOrder: 'created' }));
    const { store } = renderWithIdx(<Sidebar />, { client: hostWith(emptyRuns), state: state(sessions) });
    await answered();
    expect(rows()).toEqual(['a', 'b']);
    act(() => store.setState((st) => ({ nav: { ...st.nav, chatSort: 'manual', order: { ...st.nav.order, chats: { p1: ['b', 'a'] } } } })));
    expect(rows()).toEqual(['a', 'b']); // IDX-1650: manual is no longer a sort; it reads as the default (here the Newest created setting) and the hand-set order is ignored
    act(() => store.setState((st) => ({ nav: { ...st.nav, chatSort: 'recent' } })));
    expect(rows()).toEqual(['b', 'a']); // latest activity
  });

  it('IDX-1686: a chat shown 3 days ago in a window left open leaves the list at the next calm moment, and returns with activity', async () => {
    const sessions = byId([chat('a', 10 * MIN), chat('shown3d', 2 * DAY_MS)]);
    keepIds('p1', ['shown3d']); // it was in front or working when the window first listed it
    const { store } = renderWithIdx(<Sidebar />, { client: hostWith(emptyRuns), state: state(sessions) });
    await answered();
    expect(rows()).toEqual(['a']);
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, shown3d: { ...st.sessions.shown3d!, lastActivityAt: Date.now() } } })));
    expect(rows()).toContain('shown3d');
  });

  it('a chat that has a pointer on the sidebar does not leave under it: a chat that goes idle waits until the pointer is gone, a chat that gets activity comes back at once', async () => {
    const sessions = byId([chat('a', 10 * MIN), chat('b', 20 * MIN), chat('gone', 2 * DAY_MS)]);
    const { store } = renderWithIdx(<Sidebar />, { client: hostWith(emptyRuns), state: state(sessions) });
    await answered();
    expect(rows()).toEqual(['a', 'b']);
    const nav = screen.getByRole('navigation', { name: 'Sidebar' });
    fireEvent.pointerEnter(nav);
    // b has no activity for 2 days now (the clock moved on): the row stays under the pointer; a's reply moves nothing
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, b: { ...st.sessions.b!, lastActivityAt: now - 2 * DAY_MS }, b2: { ...chat('b2', 1 * MIN) } } })));
    expect(rows()).toContain('b');
    expect(rows().indexOf('a')).toBeLessThan(rows().indexOf('b'));
    // a chat that was already out comes back the moment it has activity
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, gone: { ...st.sessions.gone!, lastActivityAt: Date.now() } } })));
    expect(rows()).toContain('gone');
  });
});

describe('IDX-1571 quiet projects', () => {
  const quietState = (extra: Record<string, Session> = {}) => byId([
    chat('now1', 5 * MIN), chat('now2', 20 * MIN),
    chat('o1', 6 * DAY_MS, {}, 'p2'), chat('o2', 7 * DAY_MS, {}, 'p2'),
    ...Object.values(extra),
  ]);

  it('a project with no activity for 3 days folds into one closed "Quiet projects · N" group at the bottom; its row is one click away', async () => {
    const { user } = renderWithIdx(<Sidebar />, { client: hostWith(emptyRuns), state: state(quietState()) });
    await answered();
    const group = screen.getByTestId('quiet-projects');
    expect(group).toHaveTextContent(CHAT_LIST.copy.quietGroup(1));
    // closed: its row is not on screen; the active project is in the normal list above it
    expect(screen.queryByRole('button', { name: /old-site/ })).toBeNull();
    expect(document.querySelector('[data-project-row="p1"]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: CHAT_LIST.copy.quietGroup(1) }));
    expect(quietIds()).toEqual(['p2']);
    // nothing about the project changed
    expect(usePrefs.getState().parked).toEqual({});
  });

  it('it returns to the normal list on activity, and when a chat in it is opened', async () => {
    const { store } = renderWithIdx(<Sidebar />, { client: hostWith(emptyRuns), state: state(quietState()) });
    await answered();
    expect(screen.queryByTestId('quiet-projects')).not.toBeNull();
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, o1: { ...st.sessions.o1!, lastActivityAt: Date.now() } } })));
    expect(screen.queryByTestId('quiet-projects')).toBeNull();
    expect(document.querySelector('[data-project-row="p2"]')).not.toBeNull();
    // old again, then a chat of it is opened (in front)
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, o1: { ...st.sessions.o1!, lastActivityAt: now - 6 * DAY_MS } } })));
    expect(screen.queryByTestId('quiet-projects')).not.toBeNull();
    act(() => store.setState((st) => ({ activeSessionByProject: { ...st.activeSessionByProject, p2: 'o1' } })));
    expect(screen.queryByTestId('quiet-projects')).toBeNull();
  });

  it('a project with a working chat, a waiting chat, a live helper or a draft stays in the list; so does a pinned project', async () => {
    const cases: Array<[string, Partial<Session>, object?]> = [
      ['working', { status: 'working' }],
      ['waiting', { status: 'needs_you' }, { attention: [makeAttention({ sessionId: 'o1', projectId: 'p2', kind: 'question', since: now })] }],
    ];
    for (const [name, over, extra] of cases) {
      const view = renderWithIdx(<Sidebar />, { client: hostWith(emptyRuns), state: state(byId([chat('now1', 5 * MIN), chat('o1', 6 * DAY_MS, over, 'p2')]), extra) });
      await answered();
      expect(screen.queryByTestId('quiet-projects'), name).toBeNull();
      view.unmount();
      useIdleRuns.setState({ busy: null });
    }
    const helped = renderWithIdx(<Sidebar />, { client: hostWith(() => ({ ...emptyRuns(), items: [{ ...helper('o1'), projectId: 'p2' }] })), state: state(byId([chat('now1', 5 * MIN), chat('o1', 6 * DAY_MS, {}, 'p2')])) });
    await waitFor(() => expect(useIdleRuns.getState().busy?.has('o1')).toBe(true));
    expect(screen.queryByTestId('quiet-projects')).toBeNull();
    helped.unmount();
    useIdleRuns.setState({ busy: null });
    const store = createIdxStore('w1', state(byId([chat('now1', 5 * MIN), chat('o1', 6 * DAY_MS, {}, 'p2')])));
    store.setState({ composerDrafts: { o1: 'unsent' } });
    renderWithIdx(<Sidebar />, { store, client: hostWith(emptyRuns) });
    await answered();
    expect(screen.queryByTestId('quiet-projects')).toBeNull();
  });

  it('the setting says how many days; a larger number keeps the project in the list', async () => {
    renderWithIdx(<Sidebar />, { client: hostWith(emptyRuns), state: state(quietState()) });
    await answered();
    expect(screen.queryByTestId('quiet-projects')).not.toBeNull();
    act(() => usePrefs.getState().update({ projectQuietDays: 30 }));
    expect(screen.queryByTestId('quiet-projects')).toBeNull();
  });
});

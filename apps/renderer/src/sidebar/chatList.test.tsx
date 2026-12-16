import { act, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { CHAT_LIST, DAY_MS, PUT_AWAY, resolveChatListPerProject } from '#config';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { createActions } from '../store/actions';
import { DEFAULT_NAV, effectiveChatSort, navFromSaved } from '../store/nav';
import { createIdxStore } from '../store/store';
import { chatSections } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { ChatListSettings } from '../settings/ChatListSettings';
import { Sidebar } from './Sidebar';
import { visibleChatIds } from './chatOrder';
import { resetKept } from './listKeep';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
// ticket 1580 / IDX-1571: the default is 5 rows; these cases are about longer lists, so they ask for 10.
const TEN = 10;
const opts = { cap: TEN };
const chat = (i: number, ago: number, extra: object = {}) => makeSession({ id: `c${i}`, projectId: 'p1', title: `Chat ${i}`, lastEventAt: now - ago, createdAt: now - ago - 1000, ...extra });
/** 14 chats used today (c0 newest), 6 untouched for 3 days (c14..c19). Created in the same order (c0 newest). */
const many = () => Object.fromEntries([
  ...Array.from({ length: 14 }, (_, i) => chat(i, (i + 1) * 60_000)),
  ...Array.from({ length: 6 }, (_, i) => chat(14 + i, 3 * DAY_MS + i * 60_000)),
].map((c) => [c.id, c]));
const project = makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' });
const state = (sessions = many(), extra: object = {}) => ({ ...ready, projects: { p1: project }, sessions, activeProjectId: 'p1', windowProjectIds: ['p1'], sessionsLoad: { p1: { status: 'ready' as const, error: null } }, ...extra });
const rows = (): string[] => [...document.querySelectorAll('[data-sidebar-section="other-projects"] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row')!);

beforeEach(() => { resetKept(); usePrefs.getState().update({ parked: {}, chatListPerProject: TEN, putAwayArchived: Date.now() }); });

describe('IDX-563 / ticket 617 chat list sections (pure)', () => {
  it('every chat is in exactly one of pinned / listed / more / parked; the cap holds and age plays no part', () => {
    const out = chatSections(Object.values(many()), { sessions: many(), attention: [] }, null, opts);
    expect(out.active.map((x) => x.id)).toEqual(Array.from({ length: 10 }, (_, i) => `c${i}`)); // newest-created first, 10 per project
    expect(out.more.map((x) => x.id)).toEqual(['c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16', 'c17', 'c18', 'c19']); // old ones are not folded by age
    expect(out.parked).toEqual([]);
    expect(out.pinned.length + out.active.length + out.more.length + out.parked.length).toBe(20);
  });
  it('ticket 617: the order is creation time; activity, a click or a resumed CLI never moves a row', () => {
    const s = many();
    const before = chatSections(Object.values(s), { sessions: s, attention: [] }, null, opts).active.map((x) => x.id);
    s.c7 = { ...s.c7!, lastEventAt: now + 60_000, status: 'idle' }; // a resumed CLI bumps lastEventAt
    s.c2 = { ...s.c2!, lastEventAt: now + 90_000 }; // a new message
    expect(chatSections(Object.values(s), { sessions: s, attention: [] }, 'c7', opts).active.map((x) => x.id)).toEqual(before);
  });
  it('a chat that works, waits on you or is in front is always listed, even when old and past the cap; one kept stays', () => {
    const s = many();
    s.c19 = { ...s.c19!, status: 'working' };
    const attention = [makeAttention({ sessionId: 'c18', projectId: 'p1', kind: 'question', since: now })];
    const out = chatSections(Object.values(s), { sessions: s, attention }, 'c17', opts);
    expect(out.active.map((x) => x.id)).toEqual(expect.arrayContaining(['c19', 'c18', 'c17']));
    const kept = chatSections(Object.values(many()), { sessions: many(), attention: [] }, null, { ...opts, keep: new Set(['c16']) });
    expect(kept.active.map((x) => x.id)).toContain('c16');
  });
  it('ticket 925: a chat with an unread reply is always listed (its dot is on the project tab, so its row must be on screen too)', () => {
    const s = many();
    const attention = [makeAttention({ sessionId: 'c15', projectId: 'p1', kind: 'done', since: now })];
    const out = chatSections(Object.values(s), { sessions: s, attention }, null, opts);
    expect(out.active.map((x) => x.id)).toContain('c15');
    expect(out.more.map((x) => x.id)).not.toContain('c15');
  });
  it('ticket 617: a parked chat folds into parked; one that waits on you or works is listed again; the one in front stays in the fold', () => {
    const s = many();
    const parked = { c1: 1, c2: 1, c3: 1 };
    s.c2 = { ...s.c2!, status: 'working' };
    const attention = [makeAttention({ sessionId: 'c3', projectId: 'p1', kind: 'permission', since: now })];
    const out = chatSections(Object.values(s), { sessions: s, attention }, null, { ...opts, parked });
    expect(out.parked.map((x) => x.id)).toEqual(['c1']);
    expect(out.active.map((x) => x.id)).toEqual(expect.arrayContaining(['c2', 'c3']));
    expect(chatSections(Object.values(many()), { sessions: many(), attention: [] }, 'c1', { ...opts, parked }).parked.map((x) => x.id)).toEqual(['c1', 'c2', 'c3']);
  });
  it('pinned chats are never capped or folded', () => {
    const s = many();
    s.c19 = { ...s.c19!, pinned: true };
    expect(chatSections(Object.values(s), { sessions: s, attention: [] }, null, { ...opts, parked: { c19: 1 } }).pinned.map((x) => x.id)).toEqual(['c19']);
  });
  it('the number comes from CHAT_LIST; junk and out-of-range settings fall back to the default', () => {
    expect(resolveChatListPerProject(null)).toBe(CHAT_LIST.perProject);
    expect(resolveChatListPerProject(1)).toBe(CHAT_LIST.perProject);
    expect(resolveChatListPerProject(25)).toBe(25);
  });
});

describe('IDX-563 sidebar chat list', () => {
  it('design v5: shows 10, then the chats an older build parked (listed, no put-away fold); no Show more row, the rest is on the All chats page', async () => {
    usePrefs.getState().update({ parked: { c14: 1, c15: 1, c16: 1, c17: 1, c18: 1, c19: 1 } });
    renderWithIdx(<Sidebar />, { state: state() });
    expect(rows().slice(0, 10)).toEqual(Array.from({ length: 10 }, (_, i) => `c${i}`));
    expect(screen.queryByRole('button', { name: /^See .* more$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: PUT_AWAY.copy.row(6) })).toBeNull();
    expect(rows().slice(10)).toEqual(['c14', 'c15', 'c16', 'c17', 'c18', 'c19']);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('design v5: a parked chat that waits on you is back in its list with the amber dot, and no put-away fold shows it', () => {
    usePrefs.getState().update({ parked: { c18: 1, c19: 1 } });
    const s = many();
    s.c19 = { ...s.c19!, status: 'needs_you' };
    renderWithIdx(<Sidebar />, { state: state(s, { attention: [makeAttention({ sessionId: 'c19', projectId: 'p1', kind: 'question', since: now })] }) });
    expect(rows()).toContain('c19');
    expect(document.querySelector('[data-chat-row="c19"] [data-row-mark-kind="needs"]')).not.toBeNull();
  });

  it('Newest created never moves a row on a reply; Latest activity puts the chat with the newest reply first; a stored hand-set order of unpinned chats is ignored (IDX-1650: it used to make the project Manual)', () => {
    const s = many();
    const { store } = renderWithIdx(<Sidebar />, { state: state(s, { nav: navFromSaved({ order: { chats: { p1: ['c3', 'c1'] } } }) }) });
    expect(rows().slice(0, 3)).toEqual(['c0', 'c1', 'c2']);
    act(() => store.setState((st) => ({ nav: { ...st.nav, chatSort: 'created' } })));
    expect(rows().slice(0, 3)).toEqual(['c0', 'c1', 'c2']);
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, c5: { ...st.sessions.c5!, lastEventAt: now + 1000, lastActivityAt: now + 1000 } } })));
    expect(visibleChatIds(store.getState(), 'p1', now + 2000).slice(0, 6)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5']);
    act(() => store.setState((st) => ({ nav: { ...st.nav, chatSort: 'recent' } })));
    expect(visibleChatIds(store.getState(), 'p1', now + 2000)[0]).toBe('c5');
  });

  it('IDX-1650: a stored chatSort manual reads as the default; the window stays on latest activity and the walk agrees', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: state(many(), { nav: navFromSaved({ chatSort: 'manual', order: { chats: { p1: ['c3', 'c1'] } } }) }) });
    expect(effectiveChatSort(store.getState().nav, 'p1')).toBe('recent');
    expect(rows().slice(0, 3)).toEqual(['c0', 'c1', 'c2']);
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, c7: { ...st.sessions.c7!, lastActivityAt: now + 5000 } } })));
    expect(visibleChatIds(store.getState(), 'p1', now + 6000)[0]).toBe('c7');
  });

  it('ticket 653: Latest activity is the default: a status change or a click (lastEventAt) never moves a row; a message sent or a reply (lastActivityAt) does', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: state() });
    expect(store.getState().nav.chatSort).toBeNull();
    expect(effectiveChatSort(store.getState().nav, 'p1')).toBe('recent');
    expect(visibleChatIds(store.getState(), 'p1', now).slice(0, 3)).toEqual(['c0', 'c1', 'c2']);
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, c7: { ...st.sessions.c7!, lastEventAt: now + 5000 } } })));
    expect(visibleChatIds(store.getState(), 'p1', now + 6000)[0]).toBe('c0');
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, c7: { ...st.sessions.c7!, lastActivityAt: now + 5000 } } })));
    expect(visibleChatIds(store.getState(), 'p1', now + 6000)[0]).toBe('c7');
    // a busy old chat past the cap is listed (the cap is picked by activity too)
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, c19: { ...st.sessions.c19!, lastActivityAt: now + 9000 } } })));
    expect(visibleChatIds(store.getState(), 'p1', now + 9500)[0]).toBe('c19');
  });

  it('ticket 653: Settings ▸ Chat order sets the default for every window (Newest created / Latest activity, Reset); a window menu choice still wins', async () => {
    usePrefs.getState().update({ chatOrder: null });
    const view = renderWithIdx(<><Sidebar /><ChatListSettings /></>, { state: state() });
    await view.user.click(screen.getByRole('radio', { name: CHAT_LIST.copy.orderChoices.created }));
    expect(usePrefs.getState().chatOrder).toBe('created');
    expect(effectiveChatSort(view.store.getState().nav, 'p1', usePrefs.getState().chatOrder)).toBe('created');
    act(() => view.store.setState((st) => ({ nav: { ...st.nav, chatSort: 'turn' } })));
    expect(effectiveChatSort(view.store.getState().nav, 'p1', usePrefs.getState().chatOrder)).toBe('recent');
    const reset = within(screen.getByRole('radiogroup', { name: CHAT_LIST.copy.orderLabel }).parentElement!).getByRole('button', { name: CHAT_LIST.copy.reset });
    await view.user.click(reset);
    expect(usePrefs.getState().chatOrder).toBeNull();
  });

  it('the Open projects menu offers Newest first and Recent for chats (IDX-1650: no Manual), and Archive chats not used for; a choice is remembered in nav', async () => {
    const other = makeProject({ id: 'p2', name: 'web', kind: 'repo', path: '/code/web' });
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...state(), projects: { p1: project, p2: other }, windowProjectIds: ['p1', 'p2'] } });
    await user.click(screen.getByRole('button', { name: 'Project list options' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('menuitemcheckbox', { name: CHAT_LIST.copy.sortRecent })).toBeChecked(); // ticket 653: Latest activity is the default
    expect(within(menu).getByRole('menuitem', { name: CHAT_LIST.copy.parkBulk })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitemcheckbox', { name: CHAT_LIST.copy.sortManual })).toBeNull();
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: CHAT_LIST.copy.sortCreated }));
    expect(store.getState().nav.chatSort).toBe('created');
  });

  it('Settings ▸ Sidebar chats: the cap changes the list, blank or Reset puts the default back', async () => {
    usePrefs.getState().update({ chatListPerProject: null });
    const view = renderWithIdx(<><Sidebar /><ChatListSettings /></>, { state: state() });
    const input = screen.getByRole('textbox', { name: CHAT_LIST.copy.perProjectLabel });
    await view.user.clear(input);
    await view.user.type(input, '6{Enter}');
    expect(usePrefs.getState().chatListPerProject).toBe(6);
    expect(rows()).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5']);
    await view.user.clear(input);
    await view.user.type(input, '1{Enter}'); // below the minimum: refused, nothing changes
    expect(usePrefs.getState().chatListPerProject).toBe(6);
    expect(screen.getByRole('alert')).toHaveTextContent(CHAT_LIST.copy.invalid(CHAT_LIST.limits.perProject.min, CHAT_LIST.limits.perProject.max));
    const reset = within(input.closest('div')!.parentElement!).getByRole('button', { name: CHAT_LIST.copy.reset });
    await view.user.click(reset);
    expect(usePrefs.getState().chatListPerProject).toBeNull();
    expect(rows()).toHaveLength(CHAT_LIST.perProject);
  });

  it('IDX-1650: moveManual for chats stores the order but never sets a chat sort (it used to switch the window to Manual); the order survives a relaunch', () => {
    const store = createIdxStore('w1', state());
    const actions = createActions(createFakeHost({}), store);
    expect(effectiveChatSort(store.getState().nav, 'p1')).toBe('recent');
    actions.moveManual({ kind: 'chats', projectId: 'p1' }, ['c0', 'c1', 'c2'], 'c2', 'top');
    expect(store.getState().nav.chatSort).toBeNull();
    expect(effectiveChatSort(store.getState().nav, 'p1')).toBe('recent');
    expect(visibleChatIds(store.getState(), 'p1', now).slice(0, 3)).toEqual(['c0', 'c1', 'c2']); // unpinned chats ignore it
    const back = navFromSaved(JSON.parse(JSON.stringify(store.getState().nav)));
    expect(back.chatSort).toBeNull();
    expect(back.order.chats.p1?.[0]).toBe('c2');
    expect(navFromSaved({ chatSort: 'weird' }).chatSort).toBeNull();
    expect(DEFAULT_NAV.chatSort).toBeNull();
  });
});

describe('IDX-688 one activity time drives both the label and the order', () => {
  // The bug: the label read lastEventAt (bumped by every status change / tool step) while the order read lastActivityAt, so the times looked shuffled.
  const mixed = () => Object.fromEntries([
    chat(0, 0, { lastActivityAt: now - 15 * 3_600_000, lastEventAt: now - 60_000 }),
    chat(1, 0, { lastActivityAt: now - 60_000, lastEventAt: now - 20 * 3_600_000 }),
    chat(2, 0, { lastActivityAt: now - 2 * DAY_MS, lastEventAt: now }),
    chat(3, 0, { lastActivityAt: now - 10 * 3_600_000, lastEventAt: now - 3 * DAY_MS }),
    chat(4, 0, { lastActivityAt: now - 3_600_000 }),
  ].map((c) => [c.id, c]));
  const ageOf = (id: string) => new Date(document.querySelector(`[data-sidebar-section="other-projects"] [data-chat-row="${id}"] [data-row-age-rest]`)!.getAttribute('datetime')!).getTime();

  it('each row shows its activity time and the rows read newest to oldest top-down', () => {
    const s = mixed();
    renderWithIdx(<Sidebar />, { state: state(s) });
    expect(rows()).toEqual(['c1', 'c4', 'c3', 'c0', 'c2']);
    expect(rows().map(ageOf)).toEqual(rows().map((id) => s[id]!.lastActivityAt));
    const shown = rows().map(ageOf);
    expect([...shown].sort((a, b) => b - a)).toEqual(shown);
  });

  it('clicking a row does not move it or change any label', async () => {
    const s = mixed();
    const { user } = renderWithIdx(<Sidebar />, { state: state(s) });
    const before = rows(); const labels = before.map(ageOf);
    await user.click(within(document.querySelector('[data-sidebar-section="other-projects"] [data-chat-row="c2"]') as HTMLElement).getAllByRole('button')[0]!);
    expect(rows()).toEqual(before);
    expect(rows().map(ageOf)).toEqual(labels);
  });
});

describe('Recents rows carry the agent mark (IDX-1259)', () => {
  it('a chat with no project shows the mark of its agent in its slot after the title', () => {
    const q = makeProject({ id: 'q1', name: 'Plan the trip', kind: 'sandbox', path: '/tmp/q1' });
    const s = makeSession({ id: 'qs', projectId: 'q1', kind: 'grok', title: 'Plan the trip', lastEventAt: now });
    renderWithIdx(<Sidebar />, { state: { ...ready, projects: { p1: project, q1: q }, sessions: { qs: s }, activeProjectId: 'p1', windowProjectIds: ['p1'] } });
    const row = document.querySelector('[data-quick-chat="q1"]')!;
    expect(row.querySelector('[data-agent-slot] [data-cli-mark="grok"]')).not.toBeNull();
  });
});

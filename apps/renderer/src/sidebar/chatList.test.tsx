import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHAT_LIST, DAY_MS, resolveChatListOlderDays, resolveChatListPerProject } from '#config';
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

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const opts = { days: CHAT_LIST.olderDays, cap: CHAT_LIST.perProject, dayMs: DAY_MS };
const chat = (i: number, ago: number, extra: object = {}) => makeSession({ id: `c${i}`, projectId: 'p1', title: `Chat ${i}`, lastEventAt: now - ago, createdAt: now - ago - 1000, ...extra });
/** 14 chats used today (c0 newest), 6 untouched for 3 days (c14..c19). */
const many = () => Object.fromEntries([
  ...Array.from({ length: 14 }, (_, i) => chat(i, (i + 1) * 60_000)),
  ...Array.from({ length: 6 }, (_, i) => chat(14 + i, 3 * DAY_MS + i * 60_000)),
].map((c) => [c.id, c]));
const project = makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' });
const state = (sessions = many(), extra: object = {}) => ({ ...ready, projects: { p1: project }, sessions, activeProjectId: 'p1', windowProjectIds: ['p1'], sessionsLoad: { p1: { status: 'ready' as const, error: null } }, ...extra });
const rows = (): string[] => [...document.querySelectorAll('[data-this-project] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row')!);

describe('IDX-563 chat list sections (pure)', () => {
  it('every chat is in exactly one of pinned / listed / more / older; the cap and the age fold hold', () => {
    const out = chatSections(Object.values(many()), { sessions: many(), attention: [] }, null, now, opts);
    expect(out.active.map((x) => x.id)).toEqual(Array.from({ length: 10 }, (_, i) => `c${i}`)); // newest first, 10 per project
    expect(out.more.map((x) => x.id)).toEqual(['c10', 'c11', 'c12', 'c13']);
    expect(out.older.map((x) => x.id)).toEqual(['c14', 'c15', 'c16', 'c17', 'c18', 'c19']); // untouched for more than 2 days
    expect(out.pinned.length + out.active.length + out.more.length + out.older.length).toBe(20);
  });
  it('a chat that works, waits on you or is in front is always listed, even when old and past the cap', () => {
    const s = many();
    s.c19 = { ...s.c19!, status: 'working' };
    const attention = [makeAttention({ sessionId: 'c18', projectId: 'p1', kind: 'question', since: now })];
    const out = chatSections(Object.values(s), { sessions: s, attention }, 'c17', now, opts);
    expect(out.active.map((x) => x.id)).toEqual(expect.arrayContaining(['c19', 'c18', 'c17']));
    expect(out.older.map((x) => x.id)).not.toContain('c19');
  });
  it('pinned chats are never capped or folded', () => {
    const s = many();
    s.c19 = { ...s.c19!, pinned: true };
    expect(chatSections(Object.values(s), { sessions: s, attention: [] }, null, now, opts).pinned.map((x) => x.id)).toEqual(['c19']);
  });
  it('the numbers come from CHAT_LIST; junk and out-of-range settings fall back to the default', () => {
    expect(resolveChatListPerProject(null)).toBe(CHAT_LIST.perProject);
    expect(resolveChatListPerProject(1)).toBe(CHAT_LIST.perProject);
    expect(resolveChatListPerProject(25)).toBe(25);
    expect(resolveChatListOlderDays(0)).toBe(CHAT_LIST.olderDays);
    expect(resolveChatListOlderDays(7.5)).toBe(CHAT_LIST.olderDays);
    expect(resolveChatListOlderDays(7)).toBe(7);
  });
});

describe('IDX-563 sidebar chat list', () => {
  it('shows 10, then See more, then N older chats (folded, never archived), then View all', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: state() });
    expect(rows()).toEqual(Array.from({ length: 10 }, (_, i) => `c${i}`));
    await user.click(screen.getByRole('button', { name: 'See 4 more' }));
    expect(rows()).toEqual(Array.from({ length: 14 }, (_, i) => `c${i}`));
    expect(screen.queryByRole('button', { name: /See .* more/ })).toBeNull();
    const older = screen.getByRole('button', { name: '6 older chats' });
    expect(older).toHaveAttribute('aria-expanded', 'false');
    expect(rows()).not.toContain('c14');
    await user.click(older);
    expect(rows().slice(14)).toEqual(['c14', 'c15', 'c16', 'c17', 'c18', 'c19']);
    expect(screen.queryByRole('button', { name: /View all/ })).toBeNull(); // everything has a row now
    await user.click(older);
    await user.click(screen.getByRole('button', { name: 'View all 20 chats' }));
    expect(store.getState()).toMatchObject({ view: 'chats', chatsFor: 'p1' });
  });

  it('a chat waiting on you stays listed even when it is old', () => {
    const s = many();
    s.c19 = { ...s.c19!, status: 'needs_you' };
    renderWithIdx(<Sidebar />, { state: state(s, { attention: [makeAttention({ sessionId: 'c19', projectId: 'p1', kind: 'question', since: now })] }) });
    expect(rows()).toContain('c19');
    expect(screen.getByRole('button', { name: '5 older chats' })).toBeInTheDocument();
  });

  it('Recent (default): the chat last sent to or answered in goes to the top; Manual keeps your order; moving a chat by hand switches to Manual', async () => {
    const s = many();
    const { store } = renderWithIdx(<Sidebar />, { state: state(s, { nav: navFromSaved({ order: { chats: { p1: ['c3', 'c1'] } } }) }) });
    // chats were moved by hand before: that project is Manual until you choose Recent
    expect(rows().slice(0, 3)).toEqual(['c3', 'c1', 'c0']);
    act(() => store.setState((st) => ({ nav: { ...st.nav, chatSort: 'recent' } })));
    expect(rows().slice(0, 3)).toEqual(['c0', 'c1', 'c2']);
    // a reply lands in c5: it leads
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, c5: { ...st.sessions.c5!, lastEventAt: now + 1000 } } })));
    expect(visibleChatIds(store.getState(), 'p1', now + 2000)[0]).toBe('c5');
  });

  it('Recent is the default for a project with no hand-set order', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: state() });
    expect(store.getState().nav.chatSort).toBeNull();
    expect(visibleChatIds(store.getState(), 'p1', now).slice(0, 3)).toEqual(['c0', 'c1', 'c2']);
    act(() => store.setState((st) => ({ sessions: { ...st.sessions, c7: { ...st.sessions.c7!, lastEventAt: now + 5000 } } })));
    expect(visibleChatIds(store.getState(), 'p1', now + 6000)[0]).toBe('c7');
  });

  it('the Open projects menu offers Recent and Manual for chats; choosing one is remembered in nav', async () => {
    const other = makeProject({ id: 'p2', name: 'web', kind: 'repo', path: '/code/web' });
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...state(), projects: { p1: project, p2: other }, windowProjectIds: ['p1', 'p2'] } });
    await user.click(screen.getByRole('button', { name: 'Project list options' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('menuitemcheckbox', { name: CHAT_LIST.copy.sortRecent })).toBeChecked();
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: CHAT_LIST.copy.sortManual }));
    expect(store.getState().nav.chatSort).toBe('manual');
  });

  it('Settings ▸ Sidebar chats: the cap changes the list, blank or Reset puts the default back', async () => {
    usePrefs.getState().update({ chatListPerProject: null, chatListOlderDays: null });
    const view = renderWithIdx(<><Sidebar /><ChatListSettings /></>, { state: state() });
    const input = screen.getByRole('textbox', { name: CHAT_LIST.copy.perProjectLabel });
    await view.user.clear(input);
    await view.user.type(input, '4{Enter}');
    expect(usePrefs.getState().chatListPerProject).toBe(4);
    expect(rows()).toEqual(['c0', 'c1', 'c2', 'c3']);
    await view.user.clear(input);
    await view.user.type(input, '1{Enter}'); // below the minimum: refused, nothing changes
    expect(usePrefs.getState().chatListPerProject).toBe(4);
    expect(screen.getByRole('alert')).toHaveTextContent(CHAT_LIST.copy.invalid(CHAT_LIST.limits.perProject.min, CHAT_LIST.limits.perProject.max));
    const reset = within(input.closest('div')!.parentElement!).getByRole('button', { name: CHAT_LIST.copy.reset });
    await view.user.click(reset);
    expect(usePrefs.getState().chatListPerProject).toBeNull();
    expect(rows()).toHaveLength(CHAT_LIST.perProject);
  });

  it('IDX-298 still works: moving a chat by hand (drag, Move up, Move to top) switches to Manual and keeps that order; the choice survives a relaunch', () => {
    const store = createIdxStore('w1', state());
    const actions = createActions(createFakeHost({}), store);
    expect(effectiveChatSort(store.getState().nav, 'p1')).toBe('recent');
    actions.moveManual({ kind: 'chats', projectId: 'p1' }, ['c0', 'c1', 'c2'], 'c2', 'top');
    expect(store.getState().nav.chatSort).toBe('manual');
    expect(visibleChatIds(store.getState(), 'p1', now).slice(0, 3)).toEqual(['c2', 'c0', 'c1']);
    const back = navFromSaved(JSON.parse(JSON.stringify(store.getState().nav)));
    expect(back.chatSort).toBe('manual');
    expect(back.order.chats.p1?.[0]).toBe('c2');
    expect(navFromSaved({ chatSort: 'weird' }).chatSort).toBeNull();
    expect(DEFAULT_NAV.chatSort).toBeNull();
  });
});

import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHAT_LIST } from '#config';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { DEFAULT_NAV } from '../store/nav';
import { Sidebar } from './Sidebar';
import { SidebarSwitch, useSwitchPlace } from './SidebarSwitch';
import { useOutsideIndex } from '../browse/outside';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' }),
  q1: makeProject({ id: 'q1', name: 'Plan a trip', kind: 'sandbox' }),
};
const chat = (id: string, projectId: string, ago: number, over: object = {}) => makeSession({ id, projectId, title: `Chat ${id}`, titleSource: 'user', createdAt: now - ago, lastEventAt: now - ago, lastActivityAt: now - ago, ...over });
const base = (extra: object = {}) => ({ ...ready, projects, sessions: { a: chat('a', 'p1', 1000), q: chat('q', 'q1', 2000) }, activeProjectId: null, windowProjectIds: ['p1'], attention: [], ...extra });
const tab = (side: string) => screen.getByTestId(`sidebar-switch-${side}`);

describe('ticket 1563: the Chats | Projects switch', () => {
  it('two tabs, the remembered side showing; choosing the other side swaps the list and is remembered', async () => {
    useSwitchPlace.setState({ dropped: true });
    const { user } = renderWithIdx(<Sidebar />, { state: base() });
    expect(tab('projects')).toHaveAttribute('aria-selected', 'true');
    expect(document.querySelector('[data-sidebar-section="other-projects"]')).not.toBeNull();
    expect(document.querySelector('[data-sidebar-section="quick-chats"]')).toBeNull();
    await user.click(tab('chats'));
    expect(usePrefs.getState().sidebarSide).toBe('chats');
    expect(document.querySelector('[data-sidebar-section="quick-chats"]')).not.toBeNull();
    expect(document.querySelector('[data-sidebar-section="other-projects"]')).toBeNull();
  });
  it('the Chats side is one plain list of the chats with no project, and a project chat is not in it', () => {
    usePrefs.getState().update({ sidebarSide: 'chats' });
    renderWithIdx(<Sidebar />, { state: base() });
    const rows = [...document.querySelectorAll('[data-sidebar-section="quick-chats"] [data-quick-chat]')].map((e) => e.getAttribute('data-quick-chat'));
    expect(rows).toEqual(['q1']);
    expect(document.querySelector('[data-chat-row="a"]')).toBeNull();
  });
  it('it sits in the sidebar\'s own row when the shell says it did not fit, and nowhere else in the sidebar when it did', () => {
    useSwitchPlace.setState({ dropped: false });
    const { unmount } = renderWithIdx(<Sidebar />, { state: base() });
    expect(screen.queryByTestId('sidebar-switch-row')).toBeNull();
    unmount();
    useSwitchPlace.setState({ dropped: true });
    renderWithIdx(<Sidebar />, { state: base() });
    expect(within(screen.getByTestId('sidebar-switch-row')).getByTestId('sidebar-switch')).toBeInTheDocument();
  });
  it('Needs you stays on top on both sides; a dot sits on the hidden side only for a waiting chat there, never for a finished reply', () => {
    useSwitchPlace.setState({ dropped: true });
    const waiting = { sessions: { a: chat('a', 'p1', 1000), q: chat('q', 'q1', 2000, { status: 'needs_you' }) }, attention: [makeAttention({ sessionId: 'q', projectId: 'q1', kind: 'question', since: now })] };
    renderWithIdx(<Sidebar />, { state: base(waiting) });
    // Projects side showing: the waiting chat is a no-project chat, so the dot is on Chats; Needs you lists it here too.
    expect(screen.getByRole('region', { name: 'Needs you' })).toHaveAttribute('data-count', '1');
    expect(tab('chats').querySelector('[data-switch-dot="chats"]')).not.toBeNull();
    expect(tab('projects').querySelector('[data-switch-dot]')).toBeNull();
    act(() => usePrefs.getState().update({ sidebarSide: 'chats' }));
    expect(screen.getByRole('region', { name: 'Needs you' })).toBeInTheDocument();
    expect(document.querySelector('[data-switch-dot]')).toBeNull();
  });
  it('a finished reply in a project never puts a dot on the hidden side', () => {
    useSwitchPlace.setState({ dropped: true });
    usePrefs.getState().update({ sidebarSide: 'chats' });
    renderWithIdx(<Sidebar />, { state: base({ attention: [makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'done', since: now })] }) });
    expect(document.querySelector('[data-switch-dot]')).toBeNull();
  });
  it('the switch has a name and arrow keys move between its two parts', async () => {
    const { user } = renderWithIdx(<SidebarSwitch />, { state: base() });
    expect(screen.getByRole('tablist', { name: 'Sidebar side' })).toBeInTheDocument();
    tab('projects').focus();
    await user.keyboard('{ArrowLeft}');
    expect(tab('chats')).toHaveFocus();
  });
});

describe('ticket 1580: short lists and the All chats line', () => {
  const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, chat(`c${i}`, 'p1', (i + 1) * 60_000)]));
  const rowsIn = () => [...document.querySelectorAll('[data-sidebar-section="other-projects"] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row'));
  const open = { nav: { ...DEFAULT_NAV, expanded: ['p1'] } };
  it('the default is 4 rows, with one "All chats · N" line after them and no fold', () => {
    useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
    expect(CHAT_LIST.perProject).toBe(4);
    renderWithIdx(<Sidebar />, { state: { ...base({ sessions: many(30), activeProjectId: 'p1' }), ...open } as never });
    expect(rowsIn()).toEqual(['c0', 'c1', 'c2', 'c3']);
    expect(screen.getByTestId('all-chats-line-p1')).toHaveTextContent('All chats · 30');
    expect(screen.queryByRole('button', { name: /^\d+ older/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Show more|See \d+ more/ })).toBeNull();
  });
  it('a working, waiting or pinned chat is always listed, and the newest fill the rest up to 4', () => {
    useOutsideIndex.setState({ on: false, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
    const s = many(30);
    s.c25 = { ...s.c25!, status: 'working' };
    s.c26 = { ...s.c26!, status: 'needs_you' };
    s.c27 = { ...s.c27!, pinned: true };
    renderWithIdx(<Sidebar />, { state: { ...base({ sessions: s, activeProjectId: 'p1', attention: [makeAttention({ sessionId: 'c26', projectId: 'p1', kind: 'question', since: now })] }), ...open } as never });
    const rows = rowsIn();
    expect(rows).toEqual(expect.arrayContaining(['c25', 'c26']));
    expect(rows.length).toBeLessThanOrEqual(5);
    expect(rows).toContain('c0');
    // the pinned chat shows in the Pinned group (always in the sidebar), not in the project list
    expect(document.querySelector('[data-sidebar-section="pinned"] [data-chat-row="c27"]')).not.toBeNull();
  });
  it('the line counts the chats started outside the app when the host knows them, and opens the page for that project', async () => {
    useOutsideIndex.setState({ on: true, ready: true, byFolder: new Map([['/code/idx', 12]]), total: 12, askedAt: Date.now() });
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...base({ sessions: many(6), activeProjectId: 'p1' }), ...open } as never });
    expect(screen.getByTestId('all-chats-line-p1')).toHaveTextContent('All chats · 18');
    await user.click(screen.getByTestId('all-chats-line-p1'));
    expect(store.getState()).toMatchObject({ view: 'chats', chatsFor: 'p1' });
  });
  it('a count that is not known is never zero: the line shows the app\'s own chats', () => {
    useOutsideIndex.setState({ on: true, ready: false, byFolder: new Map(), total: 0, askedAt: Date.now() });
    renderWithIdx(<Sidebar />, { state: { ...base({ sessions: many(6), activeProjectId: 'p1' }), ...open } as never });
    expect(screen.getByTestId('all-chats-line-p1')).toHaveTextContent('All chats · 6');
  });
});

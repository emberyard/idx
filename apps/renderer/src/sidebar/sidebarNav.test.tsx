import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GLOSSARY, NEEDS_YOU, SIDEBAR_NAV } from '#config';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { navFromSaved } from '../store/nav';
import { Sidebar } from './Sidebar';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30 }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/website', lastOpenedAt: 20 }),
  p3: makeProject({ id: 'p3', name: 'notes', kind: 'repo', path: '/code/notes', lastOpenedAt: 10 }),
};
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now - 1000 }),
  b: makeSession({ id: 'b', projectId: 'p1', title: 'Pinned chat', pinned: true, lastEventAt: now - 9000 }),
  c: makeSession({ id: 'c', projectId: 'p2', title: 'Hero copy', lastEventAt: now - 5000, status: 'needs_you' }),
};
const state = { ...ready, projects, sessions, attention: [makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'permission', since: now })], activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: 'a' } };

describe('IDX-755 sidebar section names', () => {
  it('Needs you, Chats and Other projects are one sentence-case name each, and the count is spaced', () => {
    expect([NEEDS_YOU.label, GLOSSARY.chats, SIDEBAR_NAV.copy.otherProjects]).toEqual(['Needs you', 'Chats', 'Other projects']);
    // IDX-755: the header counts projects only; how many chats need you is the Needs you list's count, said once.
    expect(SIDEBAR_NAV.copy.sectionCount(1)).toBe('1');
    expect(SIDEBAR_NAV.copy.sectionCount(0)).toBe('0');
  });
});

describe('IDX-295 sidebar sections', () => {
  it('no Needs you section while nothing waits', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, attention: [], sessions: { ...sessions, c: { ...sessions.c, status: 'idle' } } } });
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
  });

  it('Needs you (any project) comes first, then This project, then Chats (IDX-564) when there is one, then Open projects', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, attention: [makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'permission', since: now })] } });
    const names = [...document.querySelectorAll('[data-sidebar-section]')].map((e) => e.getAttribute('data-sidebar-section'));
    // ticket 879: an empty No project fold is not drawn. IDX-1163: Needs you is pinned first again, from the one list.
    // ticket 1264: Pinned (every project's pinned chats) sits under Needs you, above the project groups.
    expect(names).toEqual(['needs-you', 'pinned', 'this-project', 'other-projects']);
    expect(within(screen.getByRole('region', { name: 'Needs you' })).getByText('Hero copy')).toBeInTheDocument();
  });

  it('This project shows the project in front; its pinned chat is in Pinned (ticket 1264), not repeated here; it is not repeated in Other projects', () => {
    renderWithIdx(<Sidebar />, { state });
    const mine = screen.getByRole('region', { name: 'This project' });
    expect(within(mine).getByText('idx')).toBeInTheDocument();
    const chats = [...mine.querySelectorAll('[data-chat-row]')].map((e) => e.getAttribute('data-chat-row'));
    expect(chats).toEqual(['a']);
    const pinned = screen.getByRole('region', { name: 'Pinned' });
    expect([...pinned.querySelectorAll('[data-chat-row]')].map((e) => e.getAttribute('data-chat-row'))).toEqual(['b']);
    expect(pinned.querySelector('[data-row-place]')).toHaveTextContent('idx');
    // With chats the text row is gone. ticket 1264: the open group's header carries + (a new chat in it) and the filter (its chats on All chats), on hover.
    expect(mine.querySelector('[data-new-chat-in="p1"]')).toBeNull();
    expect(mine.querySelector('[data-row-new-chat]')).toHaveAccessibleName('New chat in idx');
    expect(mine.querySelector('[data-row-find]')).toHaveAccessibleName('Find a chat in idx');
    const other = screen.getByRole('region', { name: 'Other projects' });
    expect([...other.querySelectorAll('[data-project-row]')].map((e) => e.getAttribute('data-project-row')).sort()).toEqual(['p2']); // notes is not open: it is one All projects… away
    expect(other.querySelector('[data-project-row="p1"]')).toBeNull();
  });

  it('Other projects are closed lines with a status dot, the waiting count and the time; no chats listed under them', () => {
    renderWithIdx(<Sidebar />, { state });
    const row = document.querySelector('[data-project-row="p2"]')!;
    expect(row).not.toHaveAttribute('data-expanded');
    // ticket 1176 (SB13): the count says it; the triangle is dropped on a project row.
    expect(within(row as HTMLElement).queryByRole('img', { name: 'Needs you' })).toBeNull();
    expect(within(row as HTMLElement).queryByLabelText('1 needs you')).toBeNull(); // IDX-1183 (R2A2): one sign for "needs you": the chat's row in the group; no triangle on the project row
    expect(within(row as HTMLElement).queryByText('Hero copy')).toBeNull();
  });

  it('with no project in front (Home) there is no This project and the list is called Projects', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, activeProjectId: null } });
    expect(screen.queryByRole('region', { name: 'This project' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Open projects' })).toBeInTheDocument();
  });
  it('IDX-1183 (R2A2, UX-17): the sections and project rows are the same in a chat, the Inbox, Projects and Activity', () => {
    const shape = (): string => [...document.querySelectorAll('nav[data-sidebar-edge] [data-sidebar-section], nav[data-sidebar-edge] [data-project-row]')].map((e) => e.getAttribute('data-sidebar-section') ?? `project ${e.getAttribute('data-project-row')}${e.hasAttribute('data-expanded') ? ' open' : ''}`).join(' | ');
    const { store } = renderWithIdx(<Sidebar />, { state: { ...state, view: 'chat' } });
    const inChat = shape();
    for (const view of ['home', 'projects', 'activity'] as const) {
      act(() => store.setState({ view, ...(view === 'home' ? { activeProjectId: null } : {}) }));
      expect(shape(), view).toBe(inChat);
    }
  });

  it('a project window has This project (its chats) and Needs you, and no Other projects', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, dedicatedProjectId: 'p1', windowProjectIds: ['p1'], attention: [makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'question', since: now })] } });
    expect(screen.getByRole('region', { name: 'This project' })).toBeInTheDocument();
    // IDX-1163: the count is the same in every window, so a project window shows the pinned group too.
    expect(screen.getByRole('region', { name: 'Needs you' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Open projects' })).toBeNull();
  });

  it('Other projects collapses to its header and opens again', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state });
    const head = screen.getByRole('button', { name: /Other projects/ });
    expect(head).toHaveAttribute('aria-expanded', 'true');
    await user.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('[data-project-row]')).toBeNull();
  });
});

describe('IDX-249 sidebar folds', () => {
  it('the Other projects fold is remembered in the window nav (saved with the layout) and restored', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state });
    await user.click(screen.getByRole('button', { name: /Other projects/ }));
    expect(store.getState().nav.otherOpen).toBe(false);
    expect(navFromSaved(JSON.parse(JSON.stringify(store.getState().nav))).otherOpen).toBe(false);
    expect(navFromSaved({ expanded: [] }).otherOpen).toBe(true);
  });

  it('Collapse all / Expand all in the header menu', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state });
    await user.click(screen.getByRole('button', { name: 'Project list options' }));
    expect(screen.queryByRole('menuitem', { name: 'Collapse all' })).toBeNull(); // ticket 639: nothing to collapse: left out, not dimmed
    await user.click(screen.getByRole('menuitem', { name: 'Expand all' }));
    expect(store.getState().nav.expanded).toEqual(['p2']);
    await user.click(screen.getByRole('button', { name: 'Project list options' }));
    expect(screen.queryByRole('menuitem', { name: 'Expand all' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Collapse all' }));
    expect(store.getState().nav.expanded).toEqual([]);
  });

  it('IDX-1183 (UX-17): clicking a project line shows or hides its chats in place; it does not leave the chat in front', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state });
    const line = document.querySelector<HTMLElement>('[data-project-row="p2"] [data-project-open]')!;
    await user.click(line);
    expect(store.getState().nav.expanded).toContain('p2');
    expect(store.getState().activeProjectId).toBe('p1');
    await user.click(line);
    expect(store.getState().nav.expanded).not.toContain('p2');
  });

  it('ticket 886: New chat starts in the project in front; with none in front it is a chat with no project (⌘N)', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state });
    expect(store.getState().activeProjectId).toBe('p1');
    const nav = screen.getAllByRole('button', { name: /^New chat/ })[0]!;
    await user.click(nav);
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
    expect(store.getState().view).toBe('chat');
  });

  it('ticket 1259: New chat always shows its key, with a project in front too (⌘N follows the project in front, ticket 1162)', () => {
    const { store } = renderWithIdx(<Sidebar />, { state });
    expect(store.getState().activeProjectId).toBe('p1');
    expect(screen.getByTestId('sidebar-new-chat').querySelector('kbd')).not.toBeNull();
  });

  it('ArrowRight on a project line opens its chats, ArrowLeft closes them', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state });
    const open = document.querySelector<HTMLElement>('[data-project-row="p2"] [data-project-open]')!;
    open.focus();
    await user.keyboard('{ArrowRight}');
    expect(store.getState().nav.expanded).toEqual(['p2']);
    await user.keyboard('{ArrowLeft}');
    expect(store.getState().nav.expanded).toEqual([]);
  });

  it('IDX-1183: a quick chat that waits on you is in the Needs you group only, not in the (closed) Quick chats fold', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, projects: { ...projects, c1: makeProject({ id: 'c1', name: 'Quick', kind: 'sandbox' }) }, sessions: { ...sessions, q: makeSession({ id: 'q', projectId: 'c1', title: 'Quick', status: 'needs_you' }) }, attention: [makeAttention({ sessionId: 'q', projectId: 'c1', kind: 'question', since: now })] } });
    expect(screen.getByRole('button', { name: /^Chats/ })).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('[data-quick-chat="c1"]')).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Needs you' })).getByText('Quick')).toBeInTheDocument();
  });

  it('IDX-564: opening a chat with no project changes no project fold (This project stays, expanded projects stay expanded)', async () => {
    const quick = { ...state, nav: navFromSaved({ expanded: ['p2'] }), projects: { ...projects, c1: makeProject({ id: 'c1', name: 'Quick', kind: 'sandbox' }) }, sessions: { ...sessions, q: makeSession({ id: 'q', projectId: 'c1', title: 'Loose chat', lastEventAt: now }) } };
    const { user, store } = renderWithIdx(<Sidebar />, { state: quick as never });
    await user.click(screen.getByRole('button', { name: /^Chats/ }));
    const before = store.getState().nav.expanded;
    await user.click(screen.getByText('Loose chat'));
    expect(store.getState().activeProjectId).toBe('c1');
    expect(store.getState().nav.expanded).toEqual(before);
    expect(within(screen.getByRole('region', { name: 'This project' })).getByText('idx')).toBeInTheDocument();
    expect(document.querySelector('[data-project-row="p2"]')).toHaveAttribute('data-expanded');
    expect(document.querySelector('[data-project-row="p1"]')).toBeNull(); // still not repeated in Open projects
  });

  it('IDX-564: This project goes away when its project leaves the window, not before', () => {
    const { store } = renderWithIdx(<Sidebar />, { state });
    act(() => store.setState({ activeProjectId: null }));
    expect(screen.getByRole('region', { name: 'This project' })).toBeInTheDocument();
    act(() => store.setState({ windowProjectIds: ['p2'] }));
    expect(screen.queryByRole('region', { name: 'This project' })).toBeNull();
  });
});

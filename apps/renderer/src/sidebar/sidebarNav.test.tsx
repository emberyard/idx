import { homeTargetProject } from '../store/selectors';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GLOSSARY, NEEDS_YOU, SIDEBAR_COLUMN, SIDEBAR_NAV, ACTION_COPY } from '#config';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { navFromSaved } from '../store/nav';
import { Sidebar } from './Sidebar';
import { usePrefs } from '../theme/prefs';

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
    expect(screen.queryByRole('region', { name: 'Next up' })).toBeNull();
  });

  it('ticket 1931: Projects and Chats only, also while a chat waits (no Needs you group, no Pinned group)', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, attention: [makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'permission', since: now })] } });
    const names = [...document.querySelectorAll('[data-sidebar-section]')].map((e) => e.getAttribute('data-sidebar-section'));
    // ticket 879: an empty No project fold is not drawn. IDX-1163: Needs you is pinned first again, from the one list.
    expect(names).toEqual(['other-projects', 'quick-chats']); // ticket 1563: one column; ticket 1746: Projects, then Chats without a project
    expect(screen.queryByRole('region', { name: 'Next up' })).toBeNull();
  });

  it('design v5: the project in front is open in the Projects list; its pinned chat is its first row (ticket 1728); the other project is one folded row', () => {
    renderWithIdx(<Sidebar />, { state });
    const list = screen.getByRole('region', { name: 'Projects' });
    expect([...list.querySelectorAll('[data-project-row]')].map((e) => e.getAttribute('data-project-row'))).toEqual(['p1', 'p2']);
    const mine = list.querySelector('[data-project-row="p1"]') as HTMLElement;
    expect(mine).toHaveAttribute('data-expanded');
    expect([...mine.querySelectorAll('[data-chat-row]')].map((e) => e.getAttribute('data-chat-row'))).toEqual(['b', 'a']);
    expect(screen.queryByRole('region', { name: 'Pinned' })).toBeNull();
    expect(list.querySelector('[data-project-row="p2"]')).not.toHaveAttribute('data-expanded');
  });

  it('Other projects are closed lines with a status dot, the waiting count and the time; no chats listed under them', () => {
    renderWithIdx(<Sidebar />, { state });
    const row = document.querySelector('[data-project-row="p2"]')!;
    expect(row).not.toHaveAttribute('data-expanded');
    // ticket 1176 (SB13): the count says it; the triangle is dropped on a project row.
    expect(within(row as HTMLElement).queryByRole('img', { name: 'Next up' })).toBeNull();
    expect(within(row as HTMLElement).queryByLabelText('1 needs you')).toBeNull(); // IDX-1183 (R2A2): one sign for "needs you": the chat's row in the group; no triangle on the project row
    expect(within(row as HTMLElement).queryByText('Hero copy')).toBeNull();
  });

  it('with no project in front (Home) every project is a folded row under the Projects label', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, activeProjectId: null } });
    expect(screen.queryByRole('region', { name: 'This project' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Projects' })).toBeInTheDocument();
    expect(document.querySelectorAll('[data-project-row][data-expanded]')).toHaveLength(0);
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

  it('a project window has This project (its chats) and no Projects list', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, dedicatedProjectId: 'p1', windowProjectIds: ['p1'], attention: [makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'question', since: now })] } });
    expect(screen.getByRole('region', { name: 'This project' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Open projects' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Projects' })).toBeNull();
  });

});

describe('IDX-249 sidebar folds', () => {

  it('Collapse all / Expand all in the project list menu', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...state, activeProjectId: null } });
    await user.click(screen.getByRole('button', { name: 'Project list options' }));
    expect(screen.queryByRole('menuitem', { name: 'Collapse all' })).toBeNull(); // ticket 639: nothing to collapse: left out, not dimmed
    await user.click(screen.getByRole('menuitem', { name: 'Expand all' }));
    expect([...store.getState().nav.expanded].sort()).toEqual(['p1', 'p2']);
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

  it('ticket 1388: New chat is always the start screen (no project, the page the app opens on), also with a project in front', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state });
    expect(store.getState().activeProjectId).toBe('p1');
    const nav = screen.getAllByRole('button', { name: /^New chat/ })[0]!;
    await user.click(nav);
    await waitFor(() => expect(store.getState().activeProjectId).toBeNull());
    expect(store.getState().view).toBe('chat');
    // ticket 1734: a normal chat, no project selected, whatever project is in front.
    expect(store.getState().homeIn).toBeNull();
    expect(homeTargetProject(store.getState())).toBeNull();
  });

  it('ticket 1734: every project header has its own New chat pen (on hover) that opens a draft in that project', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...state, nav: navFromSaved({ expanded: ['p1'] }) } });
    for (const id of ['p1', 'p2']) {
      const b = document.querySelector<HTMLElement>(`[data-project-row="${id}"] [data-row-new-chat], [data-this-project="${id}"] [data-this-project-row] [data-row-new-chat]`);
      expect(b).not.toBeNull();
      expect(b!.closest('[data-reveal]')).not.toBeNull(); // ticket 1757: the pen shows on hover
      expect(b).toHaveAccessibleName(/^New chat in /);
    }
    await user.click(document.querySelector<HTMLElement>('[data-project-row="p2"] [data-row-new-chat]')!);
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p2'));
  });

  it('ticket 1756: New sandbox sits in the Projects shelf header (not on the New chat line) and runs the sandbox action', async () => {
    const { user, client } = renderWithIdx(<Sidebar />, { state });
    expect(screen.queryByTestId('sidebar-new-sandbox')).toBeNull(); // ticket 1757: the header keeps +; sandbox and the Projects page are in its ⋯ menu
    expect(screen.getByTestId('projects-head').contains(screen.getByTestId('projects-add'))).toBe(true);
    await user.click(screen.getByTestId('projects-head-menu'));
    const b = await screen.findByRole('menuitem', { name: new RegExp(ACTION_COPY.newSandbox) });
    expect(screen.getByTestId('sidebar-new-chat').contains(b)).toBe(false);
    await user.click(b);
    await waitFor(() => expect(client.calls.some((c: { method: string }) => c.method === 'project.createSandbox')).toBe(true));
  });

  it('ticket 1259: New chat always shows its key, with a project in front too (⌘N follows the project in front, ticket 1162)', () => {
    const { store } = renderWithIdx(<Sidebar />, { state });
    expect(store.getState().activeProjectId).toBe('p1');
    expect(screen.getByTestId('sidebar-new-chat').querySelector('[data-nav-key]')).not.toBeNull();
  });

  it('ArrowRight on a project line opens its chats, ArrowLeft closes them', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state });
    const open = document.querySelector<HTMLElement>('[data-project-row="p2"] [data-project-open]')!;
    open.focus();
    await user.keyboard('{ArrowRight}');
    expect(store.getState().nav.expanded).toContain('p2');
    await user.keyboard('{ArrowLeft}');
    expect(store.getState().nav.expanded).not.toContain('p2');
  });

  it('design v5: a quick chat that waits on you is listed in Chats with the amber dot', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, projects: { ...projects, c1: makeProject({ id: 'c1', name: 'Quick', kind: 'sandbox' }) }, sessions: { ...sessions, q: makeSession({ id: 'q', projectId: 'c1', title: 'Quick', status: 'needs_you' }) }, attention: [makeAttention({ sessionId: 'q', projectId: 'c1', kind: 'question', since: now })] } });
    expect(screen.getByRole('region', { name: SIDEBAR_COLUMN.chats })).toBeInTheDocument();
    expect(document.querySelector('[data-quick-chat="c1"] [data-row-mark-kind="needs"]')).not.toBeNull();
  });

  it('design v5: opening a chat with no project folds nothing (the projects keep their state)', async () => {
    const quick = { ...state, nav: navFromSaved({ expanded: ['p2'] }), projects: { ...projects, c1: makeProject({ id: 'c1', name: 'Quick', kind: 'sandbox' }) }, sessions: { ...sessions, q: makeSession({ id: 'q', projectId: 'c1', title: 'Loose chat', lastEventAt: now }) } };
    const { user, store } = renderWithIdx(<Sidebar />, { state: quick as never });
    const before = [...store.getState().nav.expanded];
    await user.click(screen.getByText('Loose chat'));
    expect(store.getState().activeProjectId).toBe('c1');
    expect(store.getState().nav.expanded).toEqual(expect.arrayContaining(before));
    expect(document.querySelector('[data-project-row="p2"]')).toHaveAttribute('data-expanded');
  });

  it('design v5: a project leaves the list when it leaves the window, not before', () => {
    const { store } = renderWithIdx(<Sidebar />, { state });
    act(() => store.setState({ activeProjectId: null }));
    expect(document.querySelector('[data-project-row="p1"]')).not.toBeNull();
    // ticket 1728: p1 holds a pinned chat, so it stays listed after its tab closes; unpinned, it leaves.
    act(() => store.setState({ windowProjectIds: ['p2'] }));
    expect(document.querySelector('[data-project-row="p1"]')).not.toBeNull();
    act(() => store.setState({ sessions: { ...store.getState().sessions, b: { ...store.getState().sessions.b!, pinned: false } } }));
    expect(document.querySelector('[data-project-row="p1"]')).toBeNull();
  });
});

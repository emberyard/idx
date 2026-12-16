import { act, renderHook, screen, within } from '@testing-library/react';
import { CHAT_LIST, DAY_MS, LISTS } from '#config';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectBrowserList } from '../browse/Browser';
import { AllChatsPage } from '../browse/AllChatsPage';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { browseProjects, chatSections, projectInfos, sidebarSections } from '../store/selectors';
import { Sidebar } from './Sidebar';
import { merge, SidebarHold, useStableOrder } from './stableOrder';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const opts = { days: LISTS.activeDays, cap: LISTS.sidebarActiveProjects, dayMs: DAY_MS };

/** `n` repo projects; the first `active` have a chat today, the rest last moved 30 days ago. */
function seed(n: number, active: number) {
  const projects: Record<string, ReturnType<typeof makeProject>> = {};
  const sessions: Record<string, ReturnType<typeof makeSession>> = {};
  for (let i = 0; i < n; i++) {
    const old = now - 30 * DAY_MS;
    projects[`p${i}`] = makeProject({ id: `p${i}`, name: `project-${String(i).padStart(3, '0')}`, kind: 'repo', path: `/code/project-${i}`, createdAt: old, lastOpenedAt: old });
    sessions[`s${i}`] = makeSession({ id: `s${i}`, projectId: `p${i}`, title: `Chat ${i}`, lastEventAt: i < active ? now - i * 1000 : old, lastActivityAt: i < active ? now - i * 1000 : old });
  }
  return { projects, sessions };
}

describe('ticket 76 stable order', () => {
  it('merge keeps current places, drops leavers and inserts newcomers at their wanted place (appended while held)', () => {
    expect(merge(['a', 'b', 'c'], ['c', 'b', 'a'], false)).toEqual(['a', 'b', 'c']);
    expect(merge(['a', 'b', 'c'], ['b', 'c'], false)).toEqual(['b', 'c']);
    expect(merge(['a', 'b'], ['n', 'a', 'b'], false)).toEqual(['n', 'a', 'b']);
    expect(merge(['a', 'b'], ['n', 'a', 'b'], true)).toEqual(['a', 'b', 'n']);
  });
  it('a re-sort of rows that stayed waits while held, then applies when the hold ends (ticket 653); without a hold, after the idle delay', () => {
    vi.useFakeTimers();
    let held = true;
    const wrapper = ({ children }: { children: ReactNode }) => createElement(SidebarHold.Provider, { value: held }, children);
    const { result, rerender } = renderHook(({ w }) => useStableOrder(w), { initialProps: { w: ['a', 'b', 'c'] }, wrapper });
    rerender({ w: ['c', 'a', 'b'] });
    act(() => { vi.advanceTimersByTime(LISTS.resortIdleMs * 3); });
    expect(result.current).toEqual(['a', 'b', 'c']); // held: nothing moves under the pointer
    held = false;
    // ticket 653: the hold itself waited the idle delay after the pointer left, so its release applies the order at once (no second wait).
    rerender({ w: ['c', 'a', 'b'] });
    expect(result.current).toEqual(['c', 'a', 'b']);
    // a change while nothing holds still waits the delay once
    rerender({ w: ['b', 'c', 'a'] });
    expect(result.current).toEqual(['c', 'a', 'b']);
    act(() => { vi.advanceTimersByTime(LISTS.resortIdleMs); });
    expect(result.current).toEqual(['b', 'c', 'a']);
    vi.useRealTimers();
  });
});

describe('ticket 76 sections', () => {
  it('Pinned in manual order; Active = open here/anywhere, waiting, working or recent; capped; sorted by activity not clicks', () => {
    const s = seed(40, 20);
    s.projects.p30 = { ...s.projects.p30!, pinned: true, pinRank: 2 };
    s.projects.p31 = { ...s.projects.p31!, pinned: true, pinRank: 1 };
    const out = sidebarSections({ ...s, pendingArchive: {}, attention: [makeAttention({ projectId: 'p35', sessionId: 's35', kind: 'permission' })] },
      { here: new Set(['p39']), anywhere: new Set(['p38']) }, now, opts);
    expect(out.pinned.map((i) => i.project.id)).toEqual(['p31', 'p30']);
    const ids = out.active.map((i) => i.project.id);
    expect(ids).toContain('p39'); // open in this window: always listed
    expect(ids).toContain('p35'); // waiting on you: always listed
    expect(ids.length).toBe(LISTS.sidebarActiveProjects);
    expect(out.total).toBe(40);
    // A click (project.open bumps lastOpenedAt) never changes the order.
    const clicked = { ...s.projects, p5: { ...s.projects.p5!, lastOpenedAt: now + 1000 } };
    const again = sidebarSections({ ...s, projects: clicked, pendingArchive: {}, attention: [] }, { here: new Set(), anywhere: new Set() }, now, opts);
    const before = sidebarSections({ ...s, pendingArchive: {}, attention: [] }, { here: new Set(), anywhere: new Set() }, now, opts);
    expect(again.active.map((i) => i.project.id)).toEqual(before.active.map((i) => i.project.id));
  });
  it('a project with 300 chats lists pinned + at most the cap, keeping the one in front and waiting ones', () => {
    const chats = Array.from({ length: 300 }, (_, i) => makeSession({ id: `c${i}`, projectId: 'p1', lastEventAt: now - i * 60_000, lastActivityAt: now - i * 60_000, pinned: i === 250 }));
    chats[299] = { ...chats[299]!, status: 'needs_you' };
    const attention = [makeAttention({ sessionId: 'c299', projectId: 'p1', kind: 'permission' })];
    const out = chatSections(chats, { sessions: Object.fromEntries(chats.map((x) => [x.id, x])), attention }, 'c200', { cap: CHAT_LIST.perProject });
    expect(out.pinned.map((x) => x.id)).toEqual(['c250']);
    expect(out.active.length).toBe(CHAT_LIST.perProject);
    expect(out.active.map((x) => x.id)).toEqual(expect.arrayContaining(['c200', 'c299']));
    expect(out.total).toBe(300);
    // ticket 563: every chat has a row or a fold: pinned + listed + more + parked is all of them.
    expect(out.pinned.length + out.active.length + out.more.length + out.parked.length).toBe(300);
  });
});

describe('ticket 76 project browser (500 projects)', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it('renders a bounded window of rows, searches by name or path and sorts, fast', () => {
    const s = seed(500, 50);
    const t0 = performance.now();
    renderWithIdx(<ProjectBrowserList />, { state: { ...ready, ...s } });
    const ms = performance.now() - t0;
    const list = screen.getByRole('listbox', { name: 'Projects' });
    expect(list.dataset.total).toBe('500');
    expect(Number(list.dataset.rendered)).toBeLessThan(80);
    expect(ms).toBeLessThan(1500);
    const infos = projectInfos({ ...s, pendingArchive: {}, attention: [] });
    expect(browseProjects(infos, 'project-049', 'recent').map((i) => i.project.id)).toEqual(['p49']);
    expect(browseProjects(infos, '/code/project-12', 'name').map((i) => i.project.id)).toEqual(['p12', 'p120', 'p121', 'p122', 'p123', 'p124', 'p125', 'p126', 'p127', 'p128', 'p129']);
  });
  it('search filters live; ↓ then ↵ opens through the one open rule; ⌘↵ opens in a new window', async () => {
    const s = seed(500, 50);
    const { user } = renderWithIdx(<ProjectBrowserList />, { state: { ...ready, ...s } });
    const box = screen.getByRole('searchbox', { name: 'Search projects' });
    await user.type(box, 'project-49');
    expect(within(screen.getByRole('listbox', { name: 'Projects' })).getAllByRole('option').map((o) => o.getAttribute('data-browser-project'))).toEqual(['p49', 'p490', 'p491', 'p492', 'p493', 'p494', 'p495', 'p496', 'p497', 'p498', 'p499']);
    await user.keyboard('{ArrowDown}{Meta>}{Enter}{/Meta}');
    expect(pm().openPlace).toHaveBeenCalledWith('p490', { newWindow: true });
    await user.keyboard('{Enter}');
    expect(pm().openPlace).toHaveBeenCalledWith('p490', {});
  });
  it('IDX-601: the search box points at the highlighted row (aria-activedescendant) and follows the arrow keys', async () => {
    const s = seed(5, 0);
    const { user } = renderWithIdx(<ProjectBrowserList />, { state: { ...ready, ...s } });
    const box = screen.getByRole('searchbox', { name: 'Search projects' });
    const list = screen.getByRole('listbox', { name: 'Projects' });
    expect(box.getAttribute('aria-controls')).toBe(list.id);
    const current = () => document.getElementById(box.getAttribute('aria-activedescendant') ?? '');
    expect(current()?.getAttribute('role')).toBe('option');
    expect(current()?.getAttribute('aria-selected')).toBe('true');
    const first = current();
    await user.type(box, '{ArrowDown}');
    expect(current()).not.toBe(first);
    expect(current()?.getAttribute('aria-selected')).toBe('true');
  });
  it('a project open in another window offers Focus', () => {
    const s = seed(3, 3);
    renderWithIdx(<ProjectBrowserList />, { state: { ...ready, ...s, windowId: 'w1', openByWindow: { w1: [], w2: ['p1'] } } });
    const row = screen.getAllByRole('option').find((o) => o.getAttribute('data-browser-project') === 'p1')!;
    expect(within(row).getByRole('button', { name: 'Focus' })).toBeInTheDocument();
    expect(row).toHaveTextContent('Another window');
  });
});

describe('ticket 76 sidebar windows', () => {
  it('main window: only the open projects (pinned first) and Projects (the full list page, no modal) with 500 projects (ticket 415, 456)', async () => {
    const s = seed(500, 60);
    s.projects.p400 = { ...s.projects.p400!, pinned: true, pinRank: 1 };
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...ready, ...s, activeProjectId: 'p1', windowProjectIds: ['p1', 'p400', ...Array.from({ length: 20 }, (_, i) => `p${i + 2}`)] } });
    expect(within(screen.getByRole('list', { name: 'Pinned projects' })).getAllByRole('listitem').map((li) => li.getAttribute('data-project-row'))).toEqual(['p400']);
    expect(within(screen.getByRole('list', { name: 'Open projects' })).getAllByRole('listitem')).toHaveLength(21); // design v5: the project in front is a row too; the other 479 are one Projects page away
    await user.click(screen.getByTestId('projects-head-menu'));
    await user.click(await screen.findByRole('menuitem', { name: /Projects/ }));
    expect(store.getState()).toMatchObject({ activeProjectId: null, view: 'projects', paletteOpen: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('a project window shows only its project: switcher (opens the browser), its chats, show-all, quick chats collapsed', async () => {
    const s = seed(5, 5);
    for (let i = 0; i < 30; i++) s.sessions[`x${i}`] = makeSession({ id: `x${i}`, projectId: 'p2', title: `Thread ${i}`, lastEventAt: now - i * 1000, lastActivityAt: now - i * 1000 });
    s.projects.q1 = makeProject({ id: 'q1', name: 'hi', kind: 'sandbox', lastOpenedAt: now });
    s.sessions.qs1 = makeSession({ id: 'qs1', projectId: 'q1', title: 'hi', lastEventAt: now, lastActivityAt: now }); // ticket 1580: the Recents line counts the chats with no project only
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...ready, ...s, windowProjectIds: ['p2'], activeProjectId: 'p2', dedicatedProjectId: 'p2' } });
    const nav = screen.getByRole('navigation', { name: 'Sidebar' });
    expect(nav).toHaveAttribute('data-window-role', 'project');
    expect(screen.queryByRole('list', { name: 'Open projects' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Projects/ })).toBeNull();
    expect(screen.queryByText('project-001')).toBeNull(); // other projects are not listed
    // the same parts as the main window, scoped to this project: Recents (no-project chats) under its label, then the one All chats row
    expect(screen.getByTestId('recents-head')).toBeInTheDocument();
    // ticket 1580: one "All chats · N" line under the project, one under Recents; no "See more", no fold.
    expect(screen.getAllByRole('button', { name: /^\d+ more chats?/ }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('all-chats-line-p2')).toHaveTextContent(/^\d+ more chats?$/);
    expect(screen.queryByRole('button', { name: /View all chats/ })).toBeNull();
    expect(screen.getByRole('button', { name: /New chat in this project/ })).toBeInTheDocument();
    expect(document.querySelector('[data-new-chat-in]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    expect(screen.getAllByRole('button', { name: /Thread/ }).length).toBeLessThanOrEqual(4);
    await user.click(screen.getByTestId('all-chats-line-p2'));
    expect(store.getState()).toMatchObject({ view: 'chats', chatsFor: 'p2' });
    store.setState({ view: 'chat' });
    // ticket 112: switching project from a project window is the ⌘K switcher (projects and chats), not a modal list.
    await user.click(screen.getByRole('button', { name: 'Project: project-002. Switch project' }));
    expect(store.getState()).toMatchObject({ paletteOpen: true, paletteScope: 'recent' });
  });
  it('a project menu pins to the top and reorders pinned projects', async () => {
    const s = seed(3, 3);
    const { user, client, store } = renderWithIdx(<Sidebar />, { state: { ...ready, ...s, windowProjectIds: ['p1', 'p2', 'p3'] } });
    const row = screen.getByRole('button', { name: /^project-001/ });
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    await user.click(await screen.findByRole('menuitem', { name: 'Pin project' }));
    expect(client.calls).toContainEqual({ method: 'project.setPinned', params: { projectId: 'p1', pinned: true } });
    expect(store.getState().projects.p1?.pinned).toBe(true);
    expect(within(screen.getByRole('list', { name: 'Pinned projects' })).getAllByRole('listitem')).toHaveLength(1);
  });
});

describe('ticket 112 All chats page (in the window, never a modal)', () => {
  const big = () => {
    const s = seed(2, 2);
    for (let i = 0; i < 400; i++) {
      s.sessions[`x${i}`] = makeSession({ id: `x${i}`, projectId: 'p1', title: i % 2 ? `Thread ${i}` : 'hi', lastEventAt: now - i * 1000, lastActivityAt: now - i * 1000,
        ...(i === 7 ? { status: 'needs_you' as const } : i === 9 ? { status: 'working' as const } : {}) });
    }
    return { ...s, attention: [makeAttention({ sessionId: 'x7', projectId: 'p1', kind: 'permission' })] };
  };
  it('lists hundreds virtualised; search, status filter; Esc clears the search, then goes back (ticket 1264: every project, one page)', async () => {
    const { user, store } = renderWithIdx(<AllChatsPage />, { state: { ...ready, ...big(), view: 'chats', chatsFor: 'p1', windowProjectIds: ['p1'], activeProjectId: 'p1' } });
    expect(screen.getByRole('region', { name: 'All chats' })).toBeInTheDocument();
    const list = () => screen.getByRole('listbox', { name: 'All chats' });
    expect(Number(list().getAttribute('data-total'))).toBe(402); // 401 chats and the one Today heading (ticket 1790)
    expect(Number(list().getAttribute('data-rendered'))).toBeLessThan(100);
    expect(screen.queryByRole('dialog')).toBeNull();
    const box = screen.getByRole('searchbox', { name: 'Search titles and what they did' });
    expect(box).toHaveFocus();
    await user.click(screen.getByTestId('all-chats-filter-needsYou'));
    expect(list().getAttribute('data-total')).toBe('2'); // the one chat and its heading
    await user.click(screen.getByTestId('all-chats-filter-all'));
    await user.type(box, 'Thread 13');
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('');
    expect(store.getState().view).toBe('chats');
    await user.keyboard('{Escape}');
    expect(store.getState().view).toBe('chat');
  });
  it('chats with no project are on the same page, under No project', () => {
    const s = seed(1, 1);
    s.projects.q1 = makeProject({ id: 'q1', name: 'hi', kind: 'sandbox' });
    s.sessions.qs = makeSession({ id: 'qs', projectId: 'q1', title: 'hi' });
    renderWithIdx(<AllChatsPage />, { state: { ...ready, ...s, view: 'chats', chatsFor: null } });
    expect(screen.getByRole('region', { name: 'All chats' })).toBeInTheDocument();
    expect(document.querySelector('[data-all-chat="qs"]')).not.toBeNull();
  });
});

describe('ticket 76 verifier fixes', () => {
  it('quick chats are ordered by activity, never by the last click (lastOpenedAt)', async () => {
    const { sidebarChats } = await import('../store/selectors');
    const projects = {
      a: makeProject({ id: 'a', kind: 'sandbox', createdAt: 1, lastOpenedAt: 1 }),
      b: makeProject({ id: 'b', kind: 'sandbox', createdAt: 1, lastOpenedAt: now + 5000 }), // just clicked
    };
    const sessions = { sa: makeSession({ id: 'sa', projectId: 'a', lastEventAt: now, lastActivityAt: now }), sb: makeSession({ id: 'sb', projectId: 'b', lastEventAt: now - 60_000, lastActivityAt: now - 60_000 }) };
    expect(sidebarChats({ projects, sessions, pendingArchive: {} }).map((r) => r.project.id)).toEqual(['a', 'b']);
  });
});

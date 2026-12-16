import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_CHATS, CHAT_LIST, GLOSSARY, SIDEBAR_COLUMN } from '#config';
import { liveItems } from '../browse/allChats';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { useForcedOpen } from './columnSections';
import { jumpSidebarSection } from './sectionJump';
import { Sidebar } from './Sidebar';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };

/** `n` chats with no project (a sandbox project each, newest first), and a repo project with `inProject` chats. */
function seed(n: number, inProject = 0) {
  const projects: Record<string, ReturnType<typeof makeProject>> = { repo: makeProject({ id: 'repo', name: 'idx', kind: 'repo', path: '/code/idx' }) };
  const sessions: Record<string, ReturnType<typeof makeSession>> = {};
  for (let i = 0; i < n; i++) {
    projects[`q${i}`] = makeProject({ id: `q${i}`, name: `Quick ${i}`, kind: 'sandbox' });
    sessions[`s${i}`] = makeSession({ id: `s${i}`, projectId: `q${i}`, title: `Chat ${i}`, titleSource: 'user', createdAt: now - i * 1000, lastEventAt: now - i * 1000, lastActivityAt: now - i * 1000 });
  }
  for (let i = 0; i < inProject; i++) sessions[`r${i}`] = makeSession({ id: `r${i}`, projectId: 'repo', title: `Repo chat ${i}`, titleSource: 'user', createdAt: now - i * 1000, lastEventAt: now - i * 1000, lastActivityAt: now - i * 1000 });
  return { ...ready, projects, sessions, activeProjectId: null, windowProjectIds: ['repo'], attention: [] };
}
const quickRows = () => document.querySelectorAll('[data-sidebar-section="quick-chats"] [data-quick-chat]').length;
const section = (id: 'chats' | 'projects') => document.querySelector<HTMLElement>(`[data-section-id="${id}"]`);
const toggle = (id: 'chats' | 'projects') => document.querySelector<HTMLElement>(`[data-section-toggle="${id}"]`)!;

let observers: { cb: IntersectionObserverCallback; el: Element | null }[] = [];
function stubObserver() {
  observers = [];
  vi.stubGlobal('IntersectionObserver', class {
    rec: { cb: IntersectionObserverCallback; el: Element | null };
    constructor(cb: IntersectionObserverCallback) { this.rec = { cb, el: null }; observers.push(this.rec); }
    observe(el: Element) { this.rec.el = el; }
    disconnect() { this.rec.el = null; }
    unobserve() {}
    takeRecords() { return []; }
  });
}
const reachEnd = () => act(() => { for (const o of observers) if (o.el) o.cb([{ isIntersecting: true, target: o.el } as IntersectionObserverEntry], {} as IntersectionObserver); });

beforeEach(() => { usePrefs.setState({ ...usePrefs.getState(), ...DEFAULT_PREFS }); useForcedOpen.setState({ forced: { chats: null, projects: null } }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('ticket 1563 (1): one column, no switch', () => {
  it('there is no Chats | Projects switch and no stored side; both sections are there, Projects above Chats (ticket 1746)', () => {
    renderWithIdx(<Sidebar />, { state: seed(3, 2) });
    expect(screen.queryByTestId('sidebar-switch')).toBeNull();
    expect(screen.queryByTestId('sidebar-switch-row')).toBeNull();
    expect('sidebarSide' in usePrefs.getState()).toBe(false);
    const ids = [...document.querySelectorAll('[data-section-id]')].map((e) => e.getAttribute('data-section-id'));
    expect(ids).toEqual(['projects', 'chats']);
    expect(screen.getAllByRole('button', { name: /^New chat/ }).length).toBeGreaterThan(0);
  });
  it('a new chat with no project shows at once under Chats while Projects is open', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: seed(1, 1) });
    expect(quickRows()).toBe(1);
    act(() => {
      store.setState((s) => ({
        projects: { ...s.projects, qn: makeProject({ id: 'qn', name: 'Fresh', kind: 'sandbox' }) },
        sessions: { ...s.sessions, sn: makeSession({ id: 'sn', projectId: 'qn', title: 'Fresh chat', titleSource: 'user', createdAt: now + 1000, lastEventAt: now + 1000, lastActivityAt: now + 1000 }) },
      }));
    });
    expect(quickRows()).toBe(2);
    expect(within(section('chats')!).getByText('Fresh chat')).toBeInTheDocument();
    expect(section('projects')).not.toBeNull(); // Projects was open the whole time
  });
});

describe('ticket 1563 (2): the Chats section', () => {
  it('header = chevron, name, count and a small All action that opens the All chats page for chats with no project', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: seed(60, 5) });
    const head = screen.getByTestId('recents-head');
    expect(head).toHaveTextContent(GLOSSARY.noProject);
    expect(head.querySelector('[data-fold-chevron]')).not.toBeNull();
    expect(head.querySelector('[data-section-count]')).toHaveTextContent('60'); // the chats with no project only
    await user.click(screen.getByTestId('chats-head-menu'));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(`^${SIDEBAR_COLUMN.copy.all}`) }));
    expect(store.getState()).toMatchObject({ view: 'chats', chatsFor: null, chatsNoProject: true });
    const st = store.getState();
    expect(liveItems({ sessions: st.sessions, projects: st.projects, pendingArchive: st.pendingArchive, profiles: st.profiles }, new Set(), null, true)).toHaveLength(60);
  });
  it('open beside Projects: the newest N from the config table; a Settings number changes it; blank is the default', () => {
    renderWithIdx(<Sidebar />, { state: seed(40, 2) });
    expect(quickRows()).toBe(CHAT_LIST.chatsSection.shown);
    act(() => usePrefs.getState().update({ chatsSectionShown: 8 }));
    expect(quickRows()).toBe(8);
    act(() => usePrefs.getState().update({ chatsSectionShown: null }));
    expect(quickRows()).toBe(CHAT_LIST.chatsSection.shown);
  });
  it('a chat that works, waits on you or is in front is listed even past the number', () => {
    const st = seed(40, 0);
    st.sessions.s30 = { ...st.sessions.s30!, status: 'working' };
    st.sessions.s35 = { ...st.sessions.s35!, status: 'needs_you' };
    renderWithIdx(<Sidebar />, { state: { ...st, activeProjectId: 'q20', view: 'chat', activeSessionByProject: { q20: 's20' }, attention: [makeAttention({ sessionId: 's35', projectId: 'q35', kind: 'question', since: now })] } });
    const ids = [...document.querySelectorAll('[data-sidebar-section="quick-chats"] [data-quick-chat]')].map((e) => e.getAttribute('data-quick-chat'));
    expect(ids).toEqual(expect.arrayContaining(['q30', 'q35', 'q20']));
    expect(ids.length).toBeGreaterThanOrEqual(CHAT_LIST.chatsSection.shown + 2); // the newest N, plus the working and waiting ones (the one in front is among the newest or added)
  });
  it('folded: one header line and an amber dot only when a chat inside needs you', async () => {
    const st = seed(10, 1);
    const { user } = renderWithIdx(<Sidebar />, { state: st });
    await user.click(toggle('chats'));
    expect(toggle('chats')).toHaveAttribute('aria-expanded', 'false');
    expect(quickRows()).toBe(0);
    expect(document.querySelector('[data-section-needs]')).toBeNull();
  });
  it('folded with a chat that needs you: the header wears the dot', async () => {
    const st = seed(10, 1);
    st.sessions.s7 = { ...st.sessions.s7!, status: 'needs_you' };
    const { user } = renderWithIdx(<Sidebar />, { state: { ...st, attention: [makeAttention({ sessionId: 's7', projectId: 'q7', kind: 'question', since: now })] } });
    await user.click(toggle('chats'));
    expect(within(screen.getByTestId('recents-head')).getByRole('img', { name: SIDEBAR_COLUMN.copy.foldedNeeds(1) })).toBeInTheDocument();
  });
});

describe('ticket 1563 (3, 4): the Projects section and the folds', () => {
  it('Projects header keeps its two actions with hover names; each project is as before', () => {
    renderWithIdx(<Sidebar />, { state: seed(2, 2) });
    const head = screen.getByTestId('projects-head');
    expect(within(head).getByTestId('projects-head-menu')).toBeInTheDocument(); // ticket 1757: + and ⋯ (Projects page, New sandbox and the sorts are in the menu)
    expect(within(head).getByTestId('projects-add')).toBeInTheDocument();
    expect(document.querySelector('[data-project-row="repo"]')).not.toBeNull();
  });
  it('each section remembers open or closed (stored as a difference only), after a remount', async () => {
    const { user, unmount } = renderWithIdx(<Sidebar />, { state: seed(3, 2) });
    await user.click(toggle('projects'));
    expect(usePrefs.getState().sidebarFolds).toEqual({ projects: false });
    unmount();
    renderWithIdx(<Sidebar />, { state: seed(3, 2) });
    expect(toggle('projects')).toHaveAttribute('aria-expanded', 'false');
    expect(toggle('chats')).toHaveAttribute('aria-expanded', 'true');
    await user.click(toggle('projects'));
    expect(usePrefs.getState().sidebarFolds).toEqual({});
  });
  it('Projects folded: Chats fills the column and pages in more rows; a 2,500-chat fixture renders one page, not 2,500 rows', () => {
    stubObserver();
    usePrefs.getState().update({ sidebarFolds: { projects: false } });
    renderWithIdx(<Sidebar />, { state: seed(2500) });
    expect(quickRows()).toBe(CHAT_LIST.chatsSide.firstPage);
    expect(document.querySelectorAll('[data-sidebar-section="quick-chats"] li').length).toBeLessThan(CHAT_LIST.chatsSide.firstPage + 10);
    reachEnd();
    expect(quickRows()).toBe(CHAT_LIST.chatsSide.firstPage + CHAT_LIST.chatsSide.pageSize);
  });
  it('Projects hidden also fills the column with Chats', () => {
    usePrefs.getState().update({ sidebarItems: { projectsSection: false } });
    renderWithIdx(<Sidebar />, { state: seed(60, 2) });
    expect(section('projects')).toBeNull();
    expect(quickRows()).toBe(CHAT_LIST.chatsSide.firstPage);
  });
  it('Chats folded: Projects uses the column (its project rows are all there)', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: seed(30, 3) });
    await user.click(toggle('chats'));
    expect(document.querySelector('[data-project-row="repo"]')).not.toBeNull();
    expect(quickRows()).toBe(0);
  });
});

describe('ticket 1563 (5): the chat in front is always visible', () => {
  it('a chat in front inside a folded section opens that section once, and it is not stored as the choice', async () => {
    usePrefs.getState().update({ sidebarFolds: { chats: false } });
    const st = { ...seed(10, 2), view: 'chat' as const, activeProjectId: 'repo', activeSessionByProject: { repo: 'r0' } };
    const { store, user } = renderWithIdx(<Sidebar />, { state: st });
    expect(toggle('chats')).toHaveAttribute('aria-expanded', 'false'); // the front chat is a project chat: Chats stays folded
    act(() => { store.setState({ activeProjectId: 'q2', activeSessionByProject: { q2: 's2' } }); });
    expect(toggle('chats')).toHaveAttribute('aria-expanded', 'true');
    expect(usePrefs.getState().sidebarFolds).toEqual({ chats: false }); // the person's choice is untouched
    expect(document.querySelector('[data-quick-chat="q2"]')).not.toBeNull();
    await user.click(toggle('chats')); // the person folds it: it stays folded until another chat comes to the front
    expect(toggle('chats')).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('ticket 1563 (6): placement', () => {
  const menu = () => screen.getByRole('menu', { name: SIDEBAR_COLUMN.copy.sectionMenu });
  it('right-click a header: Move up puts Chats above Projects; only the difference is stored; Move down goes back and stores nothing', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: seed(3, 2) });
    fireEvent.contextMenu(screen.getByTestId('recents-head'));
    await user.click(within(menu()).getByRole('menuitem', { name: SIDEBAR_COLUMN.copy.moveUp }));
    expect(usePrefs.getState().sidebarSectionOrder).toEqual(['chats', 'projects']);
    expect([...document.querySelectorAll('[data-section-id]')].map((e) => e.getAttribute('data-section-id'))).toEqual(['chats', 'projects']);
    fireEvent.contextMenu(screen.getByTestId('recents-head'));
    await user.click(within(menu()).getByRole('menuitem', { name: SIDEBAR_COLUMN.copy.moveDown }));
    expect(usePrefs.getState().sidebarSectionOrder).toEqual([]);
  });
  it('Hide removes the section (a row of the sidebar items, switchable in Settings); nothing else is stored', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: seed(3, 2) });
    fireEvent.contextMenu(screen.getByTestId('projects-head'));
    await user.click(within(menu()).getByRole('menuitem', { name: SIDEBAR_COLUMN.copy.hide }));
    expect(section('projects')).toBeNull();
    expect(usePrefs.getState().sidebarItems).toEqual({ projectsSection: false });
    act(() => usePrefs.getState().update({ sidebarItems: {} }));
    expect(section('projects')).not.toBeNull();
  });
  it('Needs you and the app master row have no Hide: Needs you is not a section header with a menu', () => {
    const st = seed(3, 2);
    st.sessions.s1 = { ...st.sessions.s1!, status: 'needs_you' };
    renderWithIdx(<Sidebar />, { state: { ...st, attention: [makeAttention({ sessionId: 's1', projectId: 'q1', kind: 'question', since: now })] } });
    fireEvent.contextMenu(screen.getByTestId('next-up'));
    expect(screen.queryByRole('menu', { name: SIDEBAR_COLUMN.copy.sectionMenu })).toBeNull();
    expect(screen.getByRole('region', { name: 'Next up' })).toBeInTheDocument();
  });
});

describe('ticket 1563 (7): the jump key', () => {
  it('the jump moves focus from one section header to the other and wraps', () => {
    renderWithIdx(<Sidebar />, { state: seed(3, 2) });
    expect(jumpSidebarSection()).toBe(true);
    expect(toggle('projects')).toHaveFocus();
    jumpSidebarSection();
    expect(toggle('chats')).toHaveFocus();
    jumpSidebarSection();
    expect(toggle('projects')).toHaveFocus();
  });
});

describe('ticket 1563 (8): no new fold inside a project list', () => {
  it('the section header is the only fold level above a project: a project list holds no section fold', () => {
    renderWithIdx(<Sidebar />, { state: seed(3, 4) });
    expect(document.querySelectorAll('[data-section-toggle]')).toHaveLength(2);
    expect(section('projects')!.querySelectorAll('[data-section-toggle]')).toHaveLength(1);
    expect(section('projects')!.querySelectorAll('[data-project-row] [data-section-toggle]')).toHaveLength(0);
  });
});

describe('ticket 1563: layout at sidebar widths 200 to 420', () => {
  it.each([200, 260, 320, 420])('at %ipx both headers keep name, count and their actions in one row (no wrapping, nothing absolute over a button)', (w) => {
    renderWithIdx(<div style={{ width: w }} className="@container"><Sidebar /></div>, { state: seed(12, 3) });
    for (const id of ['chats', 'projects'] as const) {
      const head = section(id)!.querySelector<HTMLElement>('[data-fold-head]')!;
      expect(head.className).toContain('flex');
      expect(head.className).not.toContain('flex-wrap');
      for (const a of head.querySelectorAll('.absolute')) expect(a.matches('[data-row-end-actions]'), a.outerHTML.slice(0, 200)).toBe(true); // ticket 1757: only the hover actions overlay the right columns, never the name
      const label = head.querySelector<HTMLElement>('[data-section-toggle]')!;
      expect(label.className).toContain('min-w-0'); // the name shrinks before the actions do
    }
    expect(ALL_CHATS.copy.recentsGroup).toBeTruthy();
  });
});

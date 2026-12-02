import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALL_CHATS, CHAT_LIST } from '#config';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { liveItems } from '../browse/allChats';
import { Sidebar } from './Sidebar';
import { useSwitchPlace } from './SidebarSwitch';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };

/** `n` chats with no project (a sandbox project each), newest first by id, plus one repo project with `inProject` chats. */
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
const rowCount = () => document.querySelectorAll('[data-sidebar-section="quick-chats"] [data-quick-chat]').length;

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

afterEach(() => { vi.unstubAllGlobals(); });

describe('IDX-1580: the Chats side fills its column and pages on scroll', () => {
  it('lists more than the per-project cap, then a page more when the end of the list nears the edge', () => {
    stubObserver();
    useSwitchPlace.setState({ dropped: true });
    usePrefs.getState().update({ sidebarSide: 'chats' });
    renderWithIdx(<Sidebar />, { state: seed(300) });
    const first = CHAT_LIST.chatsSide.firstPage;
    expect(rowCount()).toBe(first);
    expect(rowCount()).toBeGreaterThan(CHAT_LIST.perProject);
    reachEnd();
    expect(rowCount()).toBe(first + CHAT_LIST.chatsSide.pageSize);
  });
  it('a 2,500-row fixture renders one page, not 2,500 rows', () => {
    stubObserver();
    useSwitchPlace.setState({ dropped: true });
    usePrefs.getState().update({ sidebarSide: 'chats' });
    renderWithIdx(<Sidebar />, { state: seed(2500) });
    expect(rowCount()).toBe(CHAT_LIST.chatsSide.firstPage);
    expect(document.querySelectorAll('[data-sidebar-section="quick-chats"] li').length).toBeLessThan(CHAT_LIST.chatsSide.firstPage + 10);
  });
  it('the header carries "All chats · N" and it opens the All chats page; the end line stays too', async () => {
    stubObserver();
    useSwitchPlace.setState({ dropped: true });
    usePrefs.getState().update({ sidebarSide: 'chats' });
    const { user, store } = renderWithIdx(<Sidebar />, { state: seed(60, 5) });
    const btn = screen.getByTestId('chats-head-all-chats');
    expect(btn).toHaveTextContent(ALL_CHATS.copy.allChatsRow(60)); // the chats with no project only: the 5 repo chats are not counted
    expect(screen.getByTestId('sidebar-view-all-chats')).toBeInTheDocument();
    await user.click(btn);
    expect(store.getState().view).toBe('chats');
    expect(store.getState().chatsFor).toBeNull();
    expect(store.getState().chatsNoProject).toBe(true);
    // the page lists exactly the chats the sidebar line counted
    const st = store.getState();
    expect(liveItems({ sessions: st.sessions, projects: st.projects, pendingArchive: st.pendingArchive, profiles: st.profiles }, new Set(), null, true)).toHaveLength(60);
  });
  it('the Projects side is unchanged: no header action, no paging sentinel', () => {
    stubObserver();
    useSwitchPlace.setState({ dropped: true });
    usePrefs.getState().update({ sidebarSide: 'projects' });
    renderWithIdx(<Sidebar />, { state: seed(60, 12) });
    expect(screen.queryByTestId('chats-head-all-chats')).toBeNull();
    expect(document.querySelector('[data-chats-more-sentinel]')).toBeNull();
    expect(document.querySelectorAll('[data-chat-row^="r"]').length).toBeLessThanOrEqual(CHAT_LIST.perProject);
  });
});

describe('ticket 1580: the Projects header buttons', () => {
  it('the Projects page button draws exactly one glyph and nothing is laid over it (the sort menu sits beside it, not on it)', () => {
    useSwitchPlace.setState({ dropped: true });
    usePrefs.getState().update({ sidebarSide: 'projects' });
    renderWithIdx(<Sidebar />, { state: seed(3, 2) });
    const btn = screen.getByTestId('projects-page');
    expect(btn.querySelectorAll('svg')).toHaveLength(1);
    const head = screen.getByTestId('projects-head').parentElement!;
    // no header action is absolutely positioned: nothing can sit on top of another button
    expect(head.querySelectorAll('.absolute')).toHaveLength(0);
  });
});

describe('ticket 1580: the sidebar side follows the chat in front', () => {
  const st = (extra: object = {}) => ({ ...seed(2, 1), ...extra });
  it('a chat with no project coming to the front switches Projects to Chats; a project chat switches back; never on its own later; stored', async () => {
    useSwitchPlace.setState({ dropped: true });
    usePrefs.getState().update({ sidebarSide: 'projects' });
    const { store } = renderWithIdx(<Sidebar />, { state: { ...st(), view: 'chat', activeProjectId: 'repo', activeSessionByProject: { repo: 'r0' } } });
    expect(usePrefs.getState().sidebarSide).toBe('projects'); // the first chat in front is not a change
    act(() => { store.setState({ activeProjectId: 'q0', activeSessionByProject: { q0: 's0' } }); });
    expect(usePrefs.getState().sidebarSide).toBe('chats');
    act(() => { usePrefs.getState().update({ sidebarSide: 'projects' }); }); // the person picks the other side by hand: it stays
    expect(usePrefs.getState().sidebarSide).toBe('projects');
    act(() => { store.setState({ activeProjectId: 'repo', activeSessionByProject: { repo: 'r0', q0: 's0' } }); });
    expect(usePrefs.getState().sidebarSide).toBe('projects');
    act(() => { usePrefs.getState().update({ sidebarSide: 'chats' }); store.setState({ activeProjectId: 'q1', activeSessionByProject: { q1: 's1' } }); });
    act(() => { store.setState({ activeProjectId: 'repo', activeSessionByProject: { repo: 'r0' } }); });
    expect(usePrefs.getState().sidebarSide).toBe('projects');
  });
});

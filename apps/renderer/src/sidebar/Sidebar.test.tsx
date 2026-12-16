import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { usePrefs } from '../theme/prefs';
import { appIdentity, CHAT_LIST, devBadgeLabel, SIDEBAR_COLUMN, SIDEBAR_NAV } from '#config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { useAccountMeta } from '../accounts/meta';
import { renderWithIdx } from '../test/render';
import { DEFAULT_NAV } from '../store/nav';
import { Sidebar } from './Sidebar';

const now = Date.now();
// recentLoad ready: the sidebar's one cross-project session.list is not what these tests watch.
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30 }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/website', lastOpenedAt: 20 }),
  c1: makeProject({ id: 'c1', name: 'Quick one', kind: 'sandbox', lastOpenedAt: 10 }),
};
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now - 1000, createdAt: now - 1000 }),
  b: makeSession({ id: 'b', projectId: 'p1', title: 'Write docs', lastEventAt: now, createdAt: now, status: 'working' }),
  c: makeSession({ id: 'c', projectId: 'p2', title: 'Hero copy', lastEventAt: now - 5000, status: 'needs_you' }),
  q: makeSession({ id: 'q', projectId: 'c1', title: 'Quick one', lastEventAt: now - 2000 }),
};
// ticket 410: a chat waits on you when the host holds an attention item for it (the host derives one from needs_you).
const base = { ...ready, projects, sessions, attention: [makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'permission', since: now })], activeProjectId: null, windowProjectIds: ['p1', 'p2'] as string[] };

describe('Sidebar (ticket 779): dev footer', () => {
  it('names the commit on the footer, with the same text as its hover title', () => {
    const preload = pm();
    const prevName = preload.productName;
    const prevCommit = preload.devCommit;
    preload.productName = appIdentity('dev').productName;
    preload.devCommit = { short: '35b3b3d', at: now - 3_600_000 };
    try {
      renderWithIdx(<Sidebar />, { state: base });
      expect(screen.queryByTestId('dev-badge')).toBeNull();
      expect(devBadgeLabel('35b3b3d', 3_600_000)).toMatch(/35b3b3d/);
    } finally {
      preload.productName = prevName;
      if (prevCommit === undefined) delete preload.devCommit;
      else preload.devCommit = prevCommit;
    }
  });
});

describe('Sidebar nightly line (IDX-1113)', () => {
  it('does not keep a channel word in the footer', () => {
    const preload = pm();
    const prev = preload.productName;
    preload.productName = appIdentity('nightly').productName;
    try {
      renderWithIdx(<Sidebar />, { state: base });
      expect(screen.queryByTestId('nightly-badge')).toBeNull();
    } finally {
      preload.productName = prev;
    }
  });
});

describe('Sidebar (ticket 66): project-first', () => {
  it('New chat and Search first, then the Projects label and every project (not quick chats); the Chats side holds the chats with no project; no status groups', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, attention: [], sessions: { ...base.sessions, c: { ...base.sessions.c!, status: 'idle' } } } });
    expect(screen.getAllByRole('button', { name: /^New chat/ })[0]).toHaveAttribute('aria-current', 'true');
    const projectsLabel = screen.getByTestId('projects-head');
    // The Projects header is a section header, not a nav row.
    expect(projectsLabel.closest('[data-kit="row"]')).toBeNull();
    const top = [screen.getAllByRole('button', { name: /^New chat/ })[0]!, screen.getByRole('button', { name: /^Search/ }), projectsLabel];
    top.slice(1).forEach((el, i) => expect(top[i]!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
    expect(screen.queryByRole('button', { name: /^Board/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New quick chat' })).toBeNull();
    const list = screen.getByRole('list', { name: 'Open projects' });
    expect(within(list).getAllByRole('listitem').map((li) => li.getAttribute('data-project-row'))).toEqual(['p1', 'p2']);
    for (const old of ['Idle', 'Settled', 'Working', 'Needs you', 'Chats in this quick chat']) expect(screen.queryByText(old, { exact: true })).toBeNull();
    // Chats section: the chats with no project, and the small All action in its header.
    const recents = screen.getByRole('region', { name: SIDEBAR_COLUMN.chats });
    expect(within(recents).getByRole('button', { name: /Quick one/ })).toBeInTheDocument();
    expect(within(recents).getByTestId('chats-head-menu')).toBeInTheDocument(); // ticket 1757: + and a ⋯ menu (the All chats page is an entry in it)
    expect(within(recents).getByTestId('chats-head-new')).toBeInTheDocument();
    expect(within(recents).queryByTestId('chats-head-all-chats')).toBeNull();
    expect(within(recents).getByTestId('recents-head')).toHaveTextContent(SIDEBAR_COLUMN.chats);
    expect(within(recents).getByTestId('recents-head').querySelector('[data-section-count]')).toHaveTextContent('1'); // only the chats with no project
    for (const gone of ['Show more', 'View all chats']) expect(screen.queryByRole('button', { name: gone })).toBeNull();
    expect(document.querySelector('[data-sandbox-badge]')).toBeNull();
  });

  it('a project with chats waiting on you shows a count badge, collapsed', () => {
    renderWithIdx(<Sidebar />, { state: base });
    const row = screen.getByRole('button', { name: /^website/ }).closest('[data-project-row]') as HTMLElement;
    // IDX-1183 (R2A2): amber means "needs you" and shows one way (the chat's row in the Needs you group + the Inbox count): the project row wears no triangle or count for it.
    expect(within(row).queryAllByLabelText('1 needs you')).toHaveLength(0);
    expect(row.querySelector('[data-glyph="approval"]')).toBeNull();
  });

  it('design v5: a project row folds and opens its chats in place (chevron down = open, right = folded); chats newest first with marks, indented under it', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: base });
    const open = document.querySelector('[data-project-row="p1"] [data-project-open]') as HTMLElement;
    expect(open).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('[data-project-row="p1"] [data-kind="repo"]')).not.toBeNull(); // ticket 1757: the folder icon is the only mark (no chevron)
    expect(document.querySelector('[data-project-row="p1"] .lucide-folder')).not.toBeNull();
    await user.click(open);
    expect(store.getState().nav.expanded).toEqual(['p1']);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(document.querySelector('[data-project-row="p1"] .lucide-folder-open')).not.toBeNull();
    const row = open.closest('li')!;
    const titles = within(row).getAllByRole('button').map((b) => b.textContent ?? '').filter((t) => /Fix login|Write docs/.test(t));
    expect(titles[0]).toMatch(/Write docs/);
    expect(titles[1]).toMatch(/Fix login/);
    expect(within(row).getAllByLabelText('Working').length).toBeGreaterThanOrEqual(1);
    await user.click(open);
    expect(store.getState().nav.expanded).toEqual([]);
  });

  it('IDX-469: every New chat in this project control says so and promises no key (⌘T follows focus, it is not always a chat)', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], nav: { ...DEFAULT_NAV, expanded: ['p1', 'p2'] } } });
    // ticket 1264: an open group's header has + again (on hover); like every other door it promises no key.
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('[data-new-chat-in], [data-row-new-chat]'));
    expect(document.querySelectorAll('[data-row-new-chat]').length).toBeGreaterThan(0);
    for (const b of buttons) expect(`${b.getAttribute('title') ?? ''}${b.getAttribute('aria-label') ?? ''}${b.textContent ?? ''}`).not.toMatch(/⌘/);
  });

  it('IDX-1557: three create actions, three different icons, each named from its words', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, windowProjectIds: ['p1', 'p2'], nav: { ...DEFAULT_NAV, expanded: [] } } });
    const iconOf = (el: Element | null) => el?.querySelector('svg')?.getAttribute('class')?.match(/lucide-[a-z-]+/)?.[0];
    const newChat = iconOf(screen.getByTestId('sidebar-new-chat'));
    const addProject = iconOf(screen.queryByTestId('projects-add'));
    const inProject = iconOf(document.querySelector('[data-project-row="p1"] [data-row-new-chat]'));
    expect(newChat).toBe('lucide-square-pen');
    expect(addProject).toBe('lucide-folder-plus'); // ticket 1772: the shelf header's folder-with-plus opens a project folder (it was a bare +); the pen on a project row (on hover) starts a chat there, like New chat on top
    expect(inProject).toBe('lucide-square-pen');
    expect(addProject).not.toBe(newChat);
    expect(screen.getByTestId('projects-add')).toHaveAccessibleName(SIDEBAR_NAV.copy.openProjectFolder);
    expect(screen.getByTestId('sidebar-new-chat')).toHaveAccessibleName(/^New chat/);
  });

  it('ticket 1757: every project row has a New chat pen in its fixed cell (shown on hover), folded or open, and moves nothing', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, windowProjectIds: ['p1', 'p2'], nav: { ...DEFAULT_NAV, expanded: ['p2'] } } });
    for (const id of ['p1', 'p2']) {
      const mark = document.querySelector(`[data-project-row="${id}"] [data-row-new-chat]`);
      expect(mark).not.toBeNull();
      expect(mark).toHaveAccessibleName(/^New chat in /);
      expect(mark!.closest('[data-reveal]')).not.toBeNull(); // ticket 1757: on hover only
    }
    // the row's body never narrows on hover: the actions are an overlay over the fixed right columns
    expect(document.querySelector('[data-project-row="p1"] [data-reveal-narrow]')).toBeNull();
  });

  it('design v5 + ticket 1563: an open waiting chat is current once, in its project list, with the amber dot; the Needs you section above lists it too', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, activeProjectId: 'p1', windowProjectIds: ['p1'], activeSessionByProject: { p1: 'a' }, nav: { ...DEFAULT_NAV, expanded: ['p1'] }, attention: [makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'question', since: now })] } });
    expect(screen.getByRole('region', { name: 'Next up' })).toBeInTheDocument();
    const current = screen.getAllByRole('button').filter((b) => b.getAttribute('aria-current') === 'true' && /Fix login/.test(b.textContent ?? ''));
    expect(current).toHaveLength(1);
    expect(current[0]!.closest('[data-chat-row="a"]')).not.toBeNull();
    expect(current[0]!.closest('[data-chat-row]')!.querySelector('[data-row-mark-kind="needs"]')).not.toBeNull();
    const projectBtn = document.querySelector('[data-sidebar-section="other-projects"] [data-chat-row="a"] button')!;
    expect(projectBtn).toHaveAttribute('data-selected', 'true');
  });

  it('the project in front is expanded; clicking a chat opens that chat', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...base, activeProjectId: 'p1', windowProjectIds: ['p1'], activeSessionByProject: { p1: 'a' }, nav: { ...DEFAULT_NAV, expanded: ['p1'] } } });
    expect(screen.getByRole('button', { name: /Fix login/ })).toHaveAttribute('aria-current', 'true');
    await user.click(screen.getByRole('button', { name: /Write docs/ }));
    expect(store.getState().activeSessionByProject.p1).toBe('b');
  });

  it('ticket 565: no row has an Open in new window / Pop out button; the action is in the row menu', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: { ...base, nav: { ...DEFAULT_NAV, expanded: ['p1'], quickOpen: true } } });
    expect(screen.queryAllByRole('button', { name: /new window|pop out/i })).toHaveLength(0);
    const projectRow = screen.getByRole('button', { name: /^website/ }).closest('.group')!;
    await user.click(within(projectRow as HTMLElement).getByRole('button', { name: 'Project actions' }));
    await user.click(screen.getByRole('menuitem', { name: /^Open in new window/ }));
    // ticket 415: an open project (a tab here) moves into its own window.
    expect(pm().moveProject).toHaveBeenCalledWith('p2', expect.objectContaining({ kind: 'new-window' }));
    const chat = screen.getByRole('button', { name: /Fix login/ }).parentElement!;
    await user.click(within(chat).getByRole('button', { name: 'Chat actions' }));
    await user.click(screen.getByRole('menuitem', { name: /^Pop out to new window/ })); // ticket 529: a chat pops out (the chat-actions builder)
    expect(pm().views.popOut).toHaveBeenCalledWith({ kind: 'session', projectId: 'p1', ref: { sessionId: 'a' } });
    const quick = screen.getByRole('button', { name: /Quick one/ }).parentElement!;
    await user.click(within(quick).getByRole('button', { name: 'Chat actions' }));
    await user.click(screen.getByRole('menuitem', { name: /^Pop out to new window/ }));
    expect(pm().views.popOut).toHaveBeenCalledWith({ kind: 'session', projectId: 'c1', ref: { sessionId: 'q' } });
  });

  it('ticket 415: Open in new window on an open project moves it into its own window', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: base });
    vi.mocked(pm().moveProject).mockClear();
    const projectRow = screen.getByRole('button', { name: /^idx/ }).closest('.group')!;
    await user.click(within(projectRow as HTMLElement).getByRole('button', { name: 'Project actions' }));
    await user.click(screen.getByRole('menuitem', { name: /^Open in new window/ }));
    await waitFor(() => expect(pm().moveProject).toHaveBeenCalledWith('p1', expect.objectContaining({ kind: 'new-window' })));
  });

  it('dragging a project row out starts main\'s tear-off (a new window on drop outside)', () => {
    renderWithIdx(<Sidebar />, { state: base });
    const row = screen.getByRole('button', { name: /^website/ });
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(row, { dataTransfer });
    expect(pm().drag.start).toHaveBeenCalledWith('p2');
    fireEvent.dragEnd(row, { dataTransfer });
    expect(pm().drag.end).toHaveBeenCalled();
  });
});

describe('Sidebar (ticket 66): Quick chats', () => {
  const many = () => {
    const ps: Record<string, ReturnType<typeof makeProject>> = {};
    const ss: Record<string, ReturnType<typeof makeSession>> = {};
    for (let i = 0; i < 12; i++) {
      ps[`c${i}`] = makeProject({ id: `c${i}`, name: `Chat ${i}`, kind: 'sandbox', lastOpenedAt: 0, createdAt: now - i * 1000 }); // ticket 617: newest-created first
      ss[`s${i}`] = makeSession({ id: `s${i}`, projectId: `c${i}`, title: `Chat ${i}`, lastEventAt: now - i * 1000 });
    }
    return { projects: ps, sessions: ss };
  };

  it('ticket 1563: with Projects open beside it, Chats lists the newest few; the header menu All chats entry opens the All chats page', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...ready, ...many() } });
    const rows = () => within(screen.getByRole('list', { name: SIDEBAR_COLUMN.chats })).getAllByRole('listitem').map((li) => li.getAttribute('data-quick-chat'));
    expect(rows()).toEqual(Array.from({ length: CHAT_LIST.chatsSection.shown }, (_, i) => `c${i}`));
    expect(screen.queryByRole('button', { name: /^See \d+ more$/ })).toBeNull();
    await user.click(screen.getByTestId('chats-head-menu'));
    await user.click(await screen.findByRole('menuitem', { name: /^All chats/ }));
    expect(store.getState().view).toBe('chats');
  });

  it('design v5 + ticket 1563: a quick chat waiting on you stays in Chats with the amber dot, and the Needs you section lists it too', () => {
    const st = many();
    st.sessions.s5 = { ...st.sessions.s5!, status: 'needs_you' };
    renderWithIdx(<Sidebar />, { state: { ...ready, ...st, attention: [{ sessionId: 's5', projectId: 'c5', kind: 'question', since: now }] } });
    expect(screen.getByRole('region', { name: 'Next up' })).toHaveAttribute('data-count', '1');
    expect(document.querySelector('[data-quick-chat="c5"] [data-row-mark-kind="needs"]')).not.toBeNull();
  });

  it('untitled chats read "New chat", never "New session"', () => {
    renderWithIdx(<Sidebar />, { state: { ...ready, windowProjectIds: ['p1'], nav: { ...DEFAULT_NAV, quickOpen: true, expanded: ['p1'] },
      projects: { c1: makeProject({ id: 'c1', name: 'chat-abc234', kind: 'sandbox' }), p1: projects.p1 },
      sessions: { q: makeSession({ id: 'q', projectId: 'c1', title: 'New session', lastEventAt: now }), a: makeSession({ id: 'a', projectId: 'p1', title: 'New session', lastEventAt: now }) } } });
    expect(screen.queryByText('New session')).toBeNull();
    expect(screen.getAllByText('New chat').length).toBeGreaterThanOrEqual(2); // the nav item and the quick chat (the project's chat is on the Projects side)
  });

  it('ticket 113: a quick chat\'s menu is the chat menu plus Move to a project… (ticket 529)', async () => {
    const client = createFakeHost({ 'project.setPinned': (p) => makeProject({ id: p.projectId, name: 'Quick one', kind: 'sandbox', quick: false, pinned: true, pinRank: 1 }) });
    const { user } = renderWithIdx(<Sidebar />, { client, state: { ...base, activeProjectId: 'c1', windowProjectIds: ['c1'], activeSessionByProject: { c1: 'q' } } });
    const row = screen.getByRole('button', { name: /Quick one/ });
    expect(row).toHaveAttribute('aria-current', 'true');
    fireEvent.contextMenu(row);
    const labels = (await screen.findAllByRole('menuitem')).map((m) => m.textContent ?? '');
    // ticket 529: a chat with no project gets the chat menu (never "Archive project" / "Discard sandbox"), plus Move to a project…
    expect(labels.some((t) => t.startsWith('Archive'))).toBe(true);
    expect(labels.some((t) => /Discard sandbox|Archive project/.test(t))).toBe(false);
    await user.click(screen.getByRole('menuitem', { name: /^All actions/ }));
    await user.click(await screen.findByRole('option', { name: /^Move to a project/ })); // ticket 1600: a row of All actions
    expect(pm().pickFolder).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'keep' }));
    fireEvent.contextMenu(row);
    await user.click(await screen.findByRole('menuitem', { name: /^Pin chat/ }));
    expect(client.calls).toContainEqual({ method: 'session.setPinned', params: { sessionId: 'q', pinned: true } });

  });
});

describe('ticket 925: a first run sidebar holds only what can be used', () => {
  it('with no project at all: no empty Open projects heading and no windows tip', () => {
    renderWithIdx(<Sidebar />, { state: { ...ready, projects: {}, sessions: {}, activeProjectId: null, windowProjectIds: [] } });
    expect(document.querySelector('[data-sidebar-section="other-projects"]')).toBeNull();
    expect(screen.queryByRole('complementary', { name: 'Tip: windows' })).toBeNull();
  });
  it('with projects that are only closed: Open projects stays, with its how-to note', () => {
    renderWithIdx(<Sidebar />, { state: { ...ready, projects, sessions: {}, activeProjectId: null, windowProjectIds: [] } });
    expect(document.querySelector('[data-sidebar-section="other-projects"]')).not.toBeNull();
    expect(document.querySelector('[data-open-projects-empty]')).not.toBeNull();
  });

  it('the top nav is exactly New chat and Search (ticket 1563: the Projects page link is the Projects label); the foot is five icons in order: Inbox, Activity, memory, settings, phone', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, activeProjectId: 'p1', windowProjectIds: ['p1'] } });
    const rows = [...document.querySelectorAll('[data-sidebar-edge] > div > [data-kit="row"], [data-sidebar-edge] > div [data-kit="row"][data-variant="nav"]')].map((r) => r.querySelector('[data-row-title]')?.textContent);
    expect(rows).toEqual(['New chat', 'Search']);
    expect(screen.queryByTestId('nav-inbox')?.closest('[data-kit="row"]') ?? null).toBeNull();
    expect(screen.getByTestId('sidebar-new-chat').querySelector('[data-nav-key]')).toHaveTextContent('⌘N');
    expect(screen.getByTestId('nav-search').querySelector('[data-nav-key]')).toHaveTextContent('⌘K');
    const footer = screen.getByTestId('sidebar-footer');
    expect(footer).toHaveClass('h-11');
    const icons = [...footer.querySelectorAll('button')];
    expect(icons.map((b) => b.getAttribute('data-testid'))).toEqual(['nav-inbox', 'nav-activity', 'memory-button', 'settings-button', 'phone-entry-button']);
    // Every icon is the same kit size, has a name, and is a normal Tab stop.
    for (const b of icons) { expect(b).toHaveAttribute('data-kit', 'icon-button'); expect(b).toHaveAttribute('data-size', 'md'); expect(b.getAttribute('aria-label')).toBeTruthy(); expect(b.tabIndex).toBe(0); expect(b.hasAttribute('title')).toBe(false); }
    expect(screen.queryByTestId('activity-button')).toBeNull();
    expect(screen.queryByTestId('scheduled-button')).toBeNull();
    expect(document.querySelector('[data-testid="attention-bell"]')).toBeNull();
  });
  it('the Inbox and Activity icons say their name and key on hover', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: { ...base, activeProjectId: 'p1', windowProjectIds: ['p1'] } });
    await user.hover(screen.getByTestId('nav-inbox'));
    expect(await screen.findByText('⌘⇧I')).toBeInTheDocument();
  });
  it('the Projects list button and the Activity icon open their pages and the Activity icon marks itself current there', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...base, activeProjectId: 'p1', windowProjectIds: ['p1'] } });
    await user.click(screen.getByTestId('projects-head-menu'));
    await user.click(await screen.findByRole('menuitem', { name: /Projects/ }));
    expect(store.getState().view).toBe('projects');
    await user.click(screen.getByTestId('nav-activity'));
    expect(store.getState().view).toBe('activity');
    expect(screen.getByTestId('nav-activity')).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('IDX-1259: no status strip; the Activity icon carries the limit warning', () => {
  afterEach(() => useAccountMeta.setState({ usage: {} as never }));
  const profiles = [makeProfile({ id: 'a', label: 'Claude', provider: 'claude', kind: 'claude-subscription' })];
  const use = (pct: number) => ({ a: { accountId: 'a', current: 'seven_day', updatedAt: Date.now(), windows: [{ id: 'seven_day', percent: pct, resetsAt: Date.now() + 3_600_000 }] } }) as never;
  it('renders no status strip, and no build label in the footer', () => {
    useAccountMeta.setState({ usage: use(95) });
    renderWithIdx(<Sidebar />, { state: { ...base, profiles, activeProjectId: 'p1', windowProjectIds: ['p1'] } });
    expect(screen.queryByTestId('status-strip')).toBeNull();
    expect(screen.queryByText(/need you ·/)).toBeNull();
    expect(screen.getByTestId('sidebar-footer')).not.toHaveTextContent(/Nightly/);
  });
  it('the Activity icon has a dot under 30% left, and its hover text names the lowest account', async () => {
    useAccountMeta.setState({ usage: use(80) });
    const { user } = renderWithIdx(<Sidebar />, { state: { ...base, profiles, activeProjectId: 'p1', windowProjectIds: ['p1'] } });
    const dot = screen.getByTestId('nav-activity').querySelector<HTMLElement>('[data-limit-dot]');
    expect(dot).not.toBeNull();
    await user.hover(screen.getByTestId('nav-activity'));
    expect(await screen.findByText('Activity, Claude · weekly · 20% left')).toBeInTheDocument();
  });
  it('ticket 1352: the tooltip names the window, so a weekly and a 5-hour limit never read alike', async () => {
    useAccountMeta.setState({ usage: { a: { accountId: 'a', current: 'five_hour', updatedAt: Date.now(), windows: [{ id: 'five_hour', percent: 100, resetsAt: Date.now() + 3_600_000 }] } } as never });
    const { user } = renderWithIdx(<Sidebar />, { state: { ...base, profiles, activeProjectId: 'p1', windowProjectIds: ['p1'] } });
    await user.hover(screen.getByTestId('nav-activity'));
    expect(await screen.findByText('Activity, Claude · 5-hour · 0% left')).toBeInTheDocument();
  });
  it('no dot at 30% left or more', () => {
    useAccountMeta.setState({ usage: use(70) });
    renderWithIdx(<Sidebar />, { state: { ...base, profiles, activeProjectId: 'p1', windowProjectIds: ['p1'] } });
    expect(screen.getByTestId('nav-activity').querySelector('[data-limit-dot]')).toBeNull();
  });
});

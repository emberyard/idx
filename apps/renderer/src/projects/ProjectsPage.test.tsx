import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LAYOUT, PROJECTS_PAGE } from '#config';
import { InboxPage } from '../inbox/InboxPage';
import { useActions } from '../store/context';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectsPage } from './ProjectsPage';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: now - 60_000 }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/site', lastOpenedAt: now - 120_000 }),
  p3: makeProject({ id: 'p3', name: 'api', kind: 'repo', path: '/code/api', lastOpenedAt: now - 500_000 }),
  // Quick chats (no folder): they are the "No project" row, never rows of their own.
  ...Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`c${i}`, makeProject({ id: `c${i}`, name: 'hi', kind: 'sandbox', lastOpenedAt: 0, createdAt: 0 })])),
  c6: makeProject({ id: 'c6', name: 'chat-abc234', kind: 'sandbox', lastOpenedAt: 0, createdAt: 0 }),
};
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now - 1000, status: 'working' }),
  a2: makeSession({ id: 'a2', projectId: 'p1', title: 'Tests', lastEventAt: now - 1500, status: 'working' }),
  b: makeSession({ id: 'b', projectId: 'p2', title: 'Hero', lastEventAt: now - 2000 }),
  b2: makeSession({ id: 'b2', projectId: 'p2', title: 'Footer', lastEventAt: now - 3000 }),
  b3: makeSession({ id: 'b3', projectId: 'p2', title: 'Nav', lastEventAt: now - 3500 }),
  b4: makeSession({ id: 'b4', projectId: 'p2', title: 'Pricing', lastEventAt: now - 3600 }),
  ...Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`h${i}`, makeSession({ id: `h${i}`, projectId: `c${i}`, title: 'hi', lastEventAt: now - i * 60_000 })])),
  h1b: makeSession({ id: 'h1b', projectId: 'c1', title: 'hi again', lastEventAt: now - 30 * 60_000 }),
  u: makeSession({ id: 'u', projectId: 'c6', title: 'New session', lastEventAt: now - 10 * 60_000 }),
};
// Three chats of the website project wait on you (an approval, an approval, a question).
const attention = [
  makeAttention({ sessionId: 'b', projectId: 'p2', kind: 'permission' }),
  makeAttention({ sessionId: 'b2', projectId: 'p2', kind: 'permission' }),
  makeAttention({ sessionId: 'b3', projectId: 'p2', kind: 'question' }),
];
const state = { ...ready, projects, sessions, attention };
const rowsOf = () => screen.getAllByRole('row').filter((r) => r.hasAttribute('data-projects-row'));

describe('Projects page (ticket 1165)', () => {
  it('has the two tabs and lists every project by recent activity, then the No project row', async () => {
    renderWithIdx(<ProjectsPage />, { state });
    for (const id of ['projects', 'chats']) expect(screen.getByTestId(`projects-tab-${id}`)).toBeInTheDocument();
    expect(screen.queryByTestId('projects-tab-past')).toBeNull();
    expect(screen.queryByTestId('projects-tab-archived')).toBeNull();
    expect(screen.getByTestId('projects-tab-projects')).toHaveTextContent('Active3');
    expect(screen.queryByRole('tab', { name: /Chats with no project|Found folders/ })).toBeNull();
    expect(screen.queryByText('Recent chats')).toBeNull(); // the aside repeated the sidebar and the Inbox
    expect(rowsOf().map((r) => r.getAttribute('data-projects-row'))).toEqual(['p1', 'p2', 'p3']);
    expect(rowsOf()[0]!.querySelector('[data-testid=projects-col-needs]')).toBeNull(); // nothing waits on p1: no status word at rest
    expect(screen.getByTestId('projects-no-project-row')).toHaveTextContent('No project · 6 chats');
    expect(screen.getByRole('table', { name: 'Projects' })).toBeInTheDocument();
  });

  it('the project name keeps a 64px floor so a phone row cannot crush it', () => {
    renderWithIdx(<ProjectsPage />, { state });
    expect(rowsOf()[0]!.querySelector('[data-projects-open]')!.className).toMatch(/\bmin-w-16\b/);
  });

  it('ticket 1259 round 2: the name floor rises to 10rem on a wide page; what a project is lives in the row hover and on its page, not in a column', () => {
    renderWithIdx(<ProjectsPage />, { state });
    expect(rowsOf()[0]!.querySelector('[data-projects-open]')!.className).toMatch(/@2xl:min-w-40/);
    expect(screen.queryByRole('columnheader')).toBeNull();
    expect(rowsOf()[0]!.querySelector('[data-project-path]')).not.toBeNull();
  });

  it('Needs you and Working columns: counts per project in words, hidden at 0', () => {
    renderWithIdx(<ProjectsPage />, { state });
    const [p1, p2, p3] = rowsOf();
    expect(within(p2!).getByTestId('projects-col-needs')).toHaveTextContent('3 need you');
    expect(within(p1!).getByTestId('projects-col-working')).toHaveTextContent('2 working');
    expect(within(p1!).queryByTestId('projects-col-needs')).toBeNull();
    expect(within(p3!).queryByTestId('projects-col-needs')).toBeNull();
    expect(within(p3!).queryByTestId('projects-col-working')).toBeNull();
    expect(screen.getByTestId('projects-summary')).toHaveTextContent('3 need you · 2 working');
    expect(within(p2!).getByLabelText(PROJECTS_PAGE.needsCount(3))).toBeInTheDocument();
  });

  it('projects-col-needs equals the Inbox Needs you list for the same seeded data (one source)', async () => {
    const inbox = renderWithIdx(<InboxPage />, { state: { ...state, view: 'home' } });
    const perProject = new Map<string, number>();
    for (const row of await screen.findAllByTestId('home-needs-row')) {
      const pid = (state.sessions as Record<string, { projectId: string }>)[row.getAttribute('data-session')!]!.projectId;
      perProject.set(pid, (perProject.get(pid) ?? 0) + 1);
    }
    inbox.unmount();
    expect([...perProject.entries()]).toEqual([['p2', 3]]);
    renderWithIdx(<ProjectsPage />, { state });
    for (const r of rowsOf()) {
      const id = r.getAttribute('data-projects-row')!;
      expect(Number(within(r).queryByTestId('projects-col-needs')?.getAttribute('data-count') ?? 0)).toBe(perProject.get(id) ?? 0);
    }
  });

  it('a row shows New chat and Pin on hover; ⋯ has the spec menu; Open in new window uses the host', async () => {
    const { user, store } = renderWithIdx(<ProjectsPage />, { state });
    const row = rowsOf()[1]!;
    expect(within(row).queryByRole('button', { name: /new window/i })).toBeNull(); // ticket 565: it is in the ⋯ menu
    await user.click(within(row).getByRole('button', { name: 'Project actions: website' }));
    for (const name of [/^Open in new window/, /^All chats/, /^Rename/, /^Reveal in Finder/, /^After a restart/, /^Remove from list/]) expect(await screen.findByRole('menuitem', { name })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: /^Open in new window/ }));
    expect(pm().openPlace).toHaveBeenCalledWith('p2', { newWindow: true });
    // ticket 1259 (pages): the row's action is New chat in that project; the name opens it.
    await user.click(within(rowsOf()[2]!).getByTestId('projects-new-chat'));
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p3'));
  });

  it('IDX-1808.1: Rename in a project row opens the in-place field (no dialog); Enter renames', async () => {
    const { user } = renderWithIdx(<ProjectsPage />, { state });
    const row = rowsOf()[1]!;
    await user.click(within(row).getByRole('button', { name: 'Project actions: website' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Rename/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const field = within(row).getByTestId('inline-edit');
    expect(field).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(within(row).queryByTestId('inline-edit')).toBeNull();
  });

  it('Up / Down move the highlighted row (wrapping, the No project row included) and Enter opens it', async () => {
    const { user, store } = renderWithIdx(<ProjectsPage />, { state });
    const search = screen.getByRole('searchbox', { name: 'Search projects' });
    const active = () => screen.getAllByRole('row').filter((r) => r.hasAttribute('data-active')).map((r) => r.getAttribute('data-projects-row') ?? 'none');
    expect(active()).toEqual(['p1']);
    search.focus();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(active()).toEqual(['none']);
    await user.keyboard('{ArrowDown}');
    expect(active()).toEqual(['p1']); // wraps
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(active()).toEqual(['p3']);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p3'));
  });

  it('sort (Recent · Name · Needs you) and search persist in the window nav state', async () => {
    const { user, store } = renderWithIdx(<ProjectsPage />, { state });
    const ids = () => rowsOf().map((r) => r.getAttribute('data-projects-row'));
    await user.click(within(screen.getByRole('group', { name: 'Sort projects' })).getByRole('button', { name: 'Name' }));
    expect(store.getState().nav.homeSort).toBe('name');
    expect(ids()).toEqual(['p3', 'p1', 'p2']);
    await user.click(within(screen.getByRole('group', { name: 'Sort projects' })).getByRole('button', { name: 'Needs you' }));
    expect(ids()[0]).toBe('p2'); // most waiting first
    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'site');
    expect(store.getState().nav.homeFilter).toBe('site');
    expect(ids()).toEqual(['p2']);
    expect(screen.queryByTestId('projects-no-project-row')).toBeNull(); // a search is over projects
  });

  it('the No project row opens the chats with no project, and Back returns to the table', async () => {
    const { user } = renderWithIdx(<ProjectsPage />, { state });
    await user.click(screen.getByTestId('projects-no-project-row'));
    const drill = await screen.findByTestId('projects-chats-drill');
    expect(drill).toHaveAttribute('data-drill', 'none');
    expect(await within(drill).findAllByRole('option')).toHaveLength(6);
    await user.click(screen.getByTestId('projects-chats-back'));
    expect(screen.getByRole('table', { name: 'Projects' })).toBeInTheDocument();
  });

  it('⋯ All chats… drills into that project and Back returns', async () => {
    const { user } = renderWithIdx(<ProjectsPage />, { state });
    await user.click(within(rowsOf()[1]!).getByRole('button', { name: 'Project actions: website' }));
    await user.click(await screen.findByRole('menuitem', { name: /^All chats/ }));
    expect(await screen.findByTestId('projects-chats-drill')).toHaveAttribute('data-drill', 'p2');
    await user.click(screen.getByTestId('projects-chats-back'));
    expect(screen.getByTestId('projects-tab-projects')).toHaveAttribute('aria-selected', 'true');
  });

  it('Remove from list… asks first (Cancel has focus), then archives and deletes through the host', async () => {
    const client = createFakeHost({ 'project.archive': () => projects.p3, 'project.delete': () => ({}) as never });
    const { user } = renderWithIdx(<ProjectsPage />, { state, client });
    await user.click(within(rowsOf()[2]!).getByRole('button', { name: 'Project actions: api' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Remove from list/ }));
    expect(await screen.findByText(/The folder is not touched/)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent(/Folder:\s?\/code\/api/);
    expect(screen.getByRole('dialog')).not.toHaveTextContent('/private');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(client.calls.some((c) => c.method === 'project.delete')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'project.delete').map((c) => c.params)).toEqual([{ projectId: 'p3' }]));
    expect(client.calls.findIndex((c) => c.method === 'project.archive')).toBeLessThan(client.calls.findIndex((c) => c.method === 'project.delete'));
  });

  it('After a restart saves the per-project choice in the same setting the General page uses', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0, autoContinueByProject: { p1: false } }) as never, 'settings.set': () => ({ sandboxCleanupDays: 0 }) as never });
    const { user } = renderWithIdx(<ProjectsPage />, { state, client });
    await user.click(within(rowsOf()[0]!).getByRole('button', { name: 'Project actions: idx' }));
    await user.click(await screen.findByRole('menuitem', { name: /^After a restart/ }));
    expect(await screen.findByRole('menuitemcheckbox', { name: /Don't continue/ })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Continue where it stopped/ }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ autoContinueByProject: { p1: true } }));
  });

  it('Add project opens the dialog with the picker, the drop line and the found folders', async () => {
    const client = createFakeHost({ 'found.list': () => ({ enabled: true, cap: null, ignored: 0, folders: [], scan: { running: false, startedAt: null, finishedAt: 1, dirsListed: 1, reading: 0, partial: false, skippedHuge: 0, error: null } }) });
    const { user } = renderWithIdx(<ProjectsPage />, { state, client });
    await user.click(screen.getByTestId('projects-add'));
    const dialog = await screen.findByTestId('projects-add-dialog');
    expect(within(dialog).getByRole('button', { name: /Choose a folder/ })).toBeInTheDocument();
    expect(within(dialog).getByText(PROJECTS_PAGE.addDialog.drop)).toBeInTheDocument();
    expect(await within(dialog).findByText('No other project folders found.')).toBeInTheDocument();
  });

  it('first install: the polish pass empty state with Add folder and New sandbox, and no table', async () => {
    renderWithIdx(<ProjectsPage />, { state: { ...ready, projects: {}, sessions: {} } });
    expect(screen.getByText('Add your first project')).toBeInTheDocument();
    const actions = screen.getByTestId('projects-empty-actions');
    expect(within(actions).getByRole('button', { name: /Add folder/ })).toBeInTheDocument();
    expect(within(actions).getByRole('button', { name: /New sandbox/ })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Projects' })).toBeNull();
  });
});

describe('old routes land on the right place (ticket 1165)', () => {
  it('a stored "noProject" or "found" tab reads as Projects, then opens the chats list / the Add dialog once', async () => {
    const a = renderWithIdx(<ProjectsPage />, { state: { ...state, projectsLegacyTab: 'noProject' } });
    expect(await screen.findByTestId('projects-chats-drill')).toHaveAttribute('data-drill', 'none');
    expect(a.store.getState().projectsLegacyTab).toBeNull();
    a.unmount();
    renderWithIdx(<ProjectsPage />, { state: { ...state, projectsLegacyTab: 'found' }, client: createFakeHost({ 'found.list': () => ({ enabled: false, cap: null, folders: [], ignored: 0, scan: { running: false, startedAt: null, finishedAt: null, dirsListed: 0, reading: 0, partial: false, skippedHuge: 0, error: null } }) }) });
    expect(await screen.findByTestId('projects-add-dialog')).toBeInTheDocument();
  });

  it('openArchive (view "archive", Settings > Archive, the project menu) shows Archived with its search; openProjects("past") shows Past chats', async () => {
    const Go = () => { const actions = useActions(); return <button type="button" onClick={() => actions.openArchive({ query: 'idx' })}>go archive</button>; };
    const r = renderWithIdx(<><Go /><ProjectsPage /></>, { state });
    await r.user.click(screen.getByRole('button', { name: 'go archive' }));
    expect(r.store.getState().view).toBe('archive');
    expect(await screen.findByTestId('projects-archived')).toBeInTheDocument();
    expect(screen.getByTestId('projects-tab-chats')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('radio', { name: /^Archived/ })).toHaveAttribute('aria-checked', 'true');
    await r.user.click(screen.getByTestId('projects-tab-projects'));
    expect(r.store.getState().view).toBe('projects');
    expect(screen.getByRole('table', { name: 'Projects' })).toBeInTheDocument();
    await r.user.click(screen.getByTestId('projects-tab-chats'));
    // All chats opens on the chats IDX itself runs; the CLIs' saved history is one filter away.
    expect(screen.getByRole('radio', { name: 'In IDX' })).toHaveAttribute('aria-checked', 'true');
    await r.user.click(screen.getByRole('radio', { name: 'Saved on this Mac' }));
    expect(await screen.findByTestId('projects-past')).toBeInTheDocument();
  });

  it('All chats lists IDX\'s own chats from every project first, then the saved history and Archived as filters', async () => {
    const r = renderWithIdx(<ProjectsPage />, { state });
    await r.user.click(screen.getByTestId('projects-tab-chats'));
    const list = await screen.findByRole('listbox', { name: /chats/i });
    for (const title of ['Fix login', 'Hero', 'Footer']) expect(within(list).getByText(title)).toBeInTheDocument();
    expect(screen.queryByText(/Reading CLI stores/)).toBeNull();
    expect(screen.getByRole('radio', { name: 'Saved on this Mac' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Archived/ })).toBeInTheDocument();
    // the agent mark is at the left of the title (as in the sidebar rows), not at the right
    const row = list.querySelector('[data-browser-chat]') as HTMLElement;
    const mark = row.querySelector('[data-all-chats-agent]') as HTMLElement;
    expect(mark).not.toBeNull();
    expect(mark.compareDocumentPosition(row.querySelector('[data-testid], button, .truncate') as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('IDX-1183: one centred column; every row action, the menu included, shows on hover or focus', () => {
    renderWithIdx(<ProjectsPage />, { state });
    expect((screen.getByTestId('projects-page') as HTMLElement).style.maxWidth).toBe(`${LAYOUT.pageColumnBase}px`);
    for (const row of rowsOf()) {
      const menu = within(row).getByRole('button', { name: /^Project actions/ });
      // ticket 1259 round 2 (owner sweep): the menu shows on hover / focus like the other row actions, never at rest.
      expect(menu.closest('[data-reveal]')).not.toBeNull(); // ticket 1339: the kit reveal
      const open = within(row).getByTestId('projects-new-chat');
      expect(open.closest('[data-reveal]')).not.toBeNull();
    }
  });
});

describe('ticket 1352: the All chats tab names each of its filters once', () => {
  it('the chat source filter and the status filter have different names (a probe or a screen reader never takes one for the other)', () => {
    renderWithIdx(<ProjectsPage />, { state: { ...state, projectsTab: 'idx' as const } });
    const names = screen.getAllByRole('radiogroup').map((g) => g.getAttribute('aria-label'));
    expect(names).toContain(PROJECTS_PAGE.chatFilters.label);
    expect(names).toContain('Status');
    expect(new Set(names).size).toBe(names.length);
  });
});

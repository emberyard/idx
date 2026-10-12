import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RENDERER } from '#config';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { homeProjects, homeRecents } from '../store/selectors';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { ChatView } = await import('../app/ChatView');
const { CommandPalette } = await import('../palette/CommandPalette');

const now = Date.now();
const projects = {
  repo: makeProject({ id: 'repo', name: 'website', kind: 'repo', path: '/Users/r/Code/website', lastOpenedAt: now - 5_000 }),
  idx: makeProject({ id: 'idx', name: 'idx', kind: 'repo', path: '/Users/r/Code/idx', lastOpenedAt: now - 50_000, pinned: true }),
  sb: makeProject({ id: 'sb', name: 'chat-k3x9q2', kind: 'sandbox', lastOpenedAt: now }),
  old: makeProject({ id: 'old', name: 'gone', kind: 'repo', archived: true }),
};
const S = (id: string, projectId: string, title: string, ago: number, extra = {}) =>
  makeSession({ id, projectId, title, lastEventAt: now - ago, ...extra });
// Host's all-projects list: what Home merges in on mount.
const all = [
  S('a', 'sb', 'Build a todo app', 60_000),
  S('b', 'repo', 'Fix login redirect', 1_000, { status: 'working' }),
  S('c', 'idx', 'Refactor store', 3_600_000, { status: 'needs_you' }),
];
const setup = () => renderWithIdx(<><ChatView /><CommandPalette /></>, { state: { projects }, client: createFakeHost({ 'session.list': () => all }) });
const rows = (label: string) => within(screen.getByRole('region', { name: label })).getAllByRole('button');

describe('Home recents: ordering and exclusions', () => {
  it('merges every project and sandbox, newest activity first, and leaves out archived, mid-Undo, shell and orphaned sessions', () => {
    const sessions = Object.fromEntries([
      S('new', 'sb', 'newest', 1), S('mid', 'repo', 'middle', 10), S('old', 'idx', 'oldest', 100),
      S('arch', 'repo', 'archived', 0, { archived: true }), S('undo', 'repo', 'undoing', 0), S('sh', 'repo', 'shell', 0, { kind: 'shell' }),
      S('orphan', 'old', 'archived project', 0), S('unknown', 'nope', 'unknown project', 0),
    ].map((x) => [x.id, x]));
    expect(homeRecents({ sessions, projects, pendingArchive: { undo: true } }, 12).map((x) => x.id)).toEqual(['new', 'mid', 'old']);
  });
  it('keeps the last 12 sessions and 6 folders (config)', () => {
    expect(RENDERER.home).toEqual({ recentLimit: 12, projectLimit: 6 });
    const sessions = Object.fromEntries(Array.from({ length: 20 }, (_, i) => S(`s${i}`, 'repo', `t${i}`, i)).map((x) => [x.id, x]));
    const out = homeRecents({ sessions, projects, pendingArchive: {} }, RENDERER.home.recentLimit);
    expect(out).toHaveLength(12);
    expect(out[0]?.id).toBe('s0');
  });
  it('Projects: folders only (no sandboxes, no archived), pinned first, then most recently opened', () => {
    expect(homeProjects(projects, 6).map((p) => p.id)).toEqual(['idx', 'repo']);
    const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => makeProject({ id: `f${i}`, kind: 'repo', lastOpenedAt: i })).map((p) => [p.id, p]));
    expect(homeProjects(many, 6).map((p) => p.id)).toEqual(['f8', 'f7', 'f6', 'f5', 'f4', 'f3']);
  });
});

describe('Home recents: rows', () => {
  it('lists sessions from every project (session.list without a project): title, place, relative time, status dot', async () => {
    const { client } = setup();
    await waitFor(() => expect(rows('Recent')).toHaveLength(3));
    expect(client.calls.find((c) => c.method === 'session.list')?.params).toEqual({});
    const [first, second, third] = rows('Recent');
    expect(first).toHaveTextContent('Fix login redirect');
    expect(first).toHaveTextContent('website');
    expect(within(first!).getByRole('img', { name: 'Working' })).toBeInTheDocument();
    expect(second).toHaveTextContent('Build a todo app');
    expect(second).toHaveTextContent('Quick chat');
    expect(second).not.toHaveTextContent('chat-k3x9q2');
    expect(second).toHaveTextContent('1m');
    expect(third).toHaveTextContent('1h');
    expect(within(third!).getByRole('img', { name: 'Needs you' })).toBeInTheDocument();
    expect(rows('Projects').map((b) => b.textContent)).toEqual(['idx/Users/r/Code/idx', 'website/Users/r/Code/website']);
  });
  it('clicking a recent opens its project in this window with that session selected; a folder row opens the folder', async () => {
    const { user, store } = setup();
    await waitFor(() => expect(rows('Recent')).toHaveLength(3));
    await user.click(screen.getByRole('button', { name: /Build a todo app/ }));
    await waitFor(() => expect(store.getState().activeSessionByProject.sb).toBe('a'));
    expect(store.getState().activeProjectId).toBe('sb');
    expect(store.getState().windowProjectIds).toContain('sb');
    act(() => { store.setState({ activeProjectId: null }); });
    await user.click(await screen.findByRole('button', { name: /^idx/ }));
    expect(store.getState().activeProjectId).toBe('idx');
  });
  it('with nothing yet it says so quietly (no old "No projects yet" state)', async () => {
    renderWithIdx(<ChatView />);
    expect(await screen.findByText('Your chats and folders will show up here.')).toBeInTheDocument();
  });
});

describe('Home recents: keyboard', () => {
  it('↓ from the composer enters the list, ↑/↓ move, ↑ on the first row and Esc return to the composer, ↑ from the composer lands on the last row', async () => {
    const { user } = setup();
    await waitFor(() => expect(rows('Recent')).toHaveLength(3));
    const box = screen.getByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(box).toHaveFocus());
    const items = [...rows('Recent'), ...rows('Projects')];
    await user.keyboard('{ArrowDown}');
    expect(items[0]).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(items[2]).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(box).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowUp}');
    expect(box).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(items.at(-1)).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(items.at(-1)).toHaveFocus(); // the end of the list stays put
  });
  it('typing keeps ↓ in the text until the caret is at the end', async () => {
    const { user } = setup();
    await waitFor(() => expect(rows('Recent')).toHaveLength(3));
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'hello{ArrowLeft}{ArrowLeft}{ArrowDown}');
    // jsdom does not move the caret on ↓; still at "hel|lo", so the list was not entered.
    expect(box).toHaveFocus();
  });
  it('Enter on a focused row opens it', async () => {
    const { user, store } = setup();
    await waitFor(() => expect(rows('Recent')).toHaveLength(3));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus());
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(store.getState().activeSessionByProject.repo).toBe('b'));
    expect(store.getState().activeProjectId).toBe('repo');
  });
});

describe('archived projects stay out of Home and ⌘K (IDX-25)', () => {
  it('sessions of an archived project are not listed on Home or in ⌘K, so picking one can never un-archive it; quick-chat hints read "Quick chat"', async () => {
    const withArchived = [...all, S('z', 'old', 'Chat in an archived project', 0)];
    const { user, store, client } = renderWithIdx(<><ChatView /><CommandPalette /></>, { state: { projects }, client: createFakeHost({ 'session.list': () => withArchived }) });
    await waitFor(() => expect(rows('Recent')).toHaveLength(3));
    expect(store.getState().sessions.z).toBeDefined();
    expect(screen.queryByText('Chat in an archived project')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open recent…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    expect(within(dialog).queryByText('Chat in an archived project')).toBeNull();
    expect(within(dialog).queryByRole('option', { name: /gone/ })).toBeNull();
    expect(within(dialog).getByRole('option', { name: /Build a todo app/ })).toHaveTextContent('Quick chat');
    // ticket 61: an untitled quick chat is listed as "New chat", never by its generated folder id.
    expect(within(dialog).queryByRole('option', { name: /chat-k3x9q2/ })).toBeNull();
    expect(within(dialog).getByRole('option', { name: /^New chat/ })).toHaveTextContent('Quick chat');
    expect(dialog).not.toHaveTextContent('/tmp/scratch');
    expect(client.calls.some((c) => c.method === 'project.open')).toBe(false);
  });
});

describe('Home quick actions', () => {
  it('New chat creates nothing until the first prompt; Add folder picks a folder and creates the project; Open recent… opens ⌘K scoped to projects and chats', async () => {
    const { user, client, store } = setup();
    client.handlers['session.quickStart'] = () => ({ project: makeProject({ id: 'c1', kind: 'sandbox' }), session: makeSession({ id: 'sq', projectId: 'c1' }) });
    vi.mocked(pm().pickFolder).mockResolvedValueOnce('/Users/r/Code/new');
    client.handlers['project.create'] = ({ path }) => makeProject({ id: 'n1', name: 'new', path });
    const quick = screen.getByRole('group', { name: 'Quick actions' });
    expect(within(quick).getAllByRole('button').map((b) => b.textContent)).toEqual(['New chat', 'Add folder', 'Open recent…']);

    await user.click(within(quick).getByRole('button', { name: 'Open recent…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    expect(within(dialog).getByRole('textbox', { name: 'Open a recent project or chat' })).toBeInTheDocument();
    expect(within(dialog).queryByText('Toggle sidebar')).toBeNull();
    expect(within(dialog).getByRole('option', { name: /^website/ })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(store.getState().paletteScope).toBe('all');

    await user.click(within(quick).getByRole('button', { name: 'Add folder' }));
    await waitFor(() => expect(store.getState().activeProjectId).toBe('n1'));
    expect(client.calls.find((c) => c.method === 'project.create')?.params).toEqual({ path: '/Users/r/Code/new' });

    act(() => { store.setState({ activeProjectId: null }); });
    // Polish A: New chat focuses the Home composer and creates nothing until the first prompt.
    await user.click(within(screen.getByRole('group', { name: 'Quick actions' })).getByRole('button', { name: 'New chat' }));
    expect(store.getState().activeProjectId).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.quickStart')).toBe(false);
  });
});

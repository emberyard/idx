import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectsHome } from '../home/ProjectsHome';
import { CommandPalette } from '../palette/CommandPalette';
import { Sidebar } from '../sidebar/Sidebar';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { createActions } from './actions';
import { createIdxStore } from './store';

/**
 * ticket 99: creating a project or a chat ends with the caret where the next keystroke belongs, never in a dead end:
 * Add folder / a dropped folder lands in the new project's composer, ⌘T on Home is New chat, a dropped file is refused
 * out loud, and ⌘K only offers "New chat in this project" with a project in front.
 */
const folder = (path: string) => makeProject({ id: `id:${path}`, name: path.split('/').pop()!, path, kind: 'repo' });
const createHost = () => createFakeHost({
  'project.create': ({ path }) => { if (path.endsWith('.png')) throw new Error(`Not a folder: ${path}`); return folder(path); },
  'session.create': (p) => makeSession({ id: 'new', projectId: p.projectId }),
});
function setup(state: Parameters<typeof createIdxStore>[1] = {}) {
  const store = createIdxStore('w1', { draft: { model: null, mode: 'ask', profileId: 'personal' }, boot: { status: 'ready', error: null }, ...state });
  const host = createHost();
  return { store, host, actions: createActions(host, store) };
}
beforeEach(() => { useToasts.setState({ items: [] }); });

/** Home's Projects inside an outer drop zone standing in for the chat column (which attaches drops). */
function HomeProjectsDrop({ onOuterDrop }: { onOuterDrop: () => void }) {
  return <div onDrop={onOuterDrop} onDragOver={(e) => e.preventDefault()}><ProjectsHome /></div>;
}

describe('ticket 99: creating a project', () => {
  it('Add folder opens the new project and puts the caret in its composer', async () => {
    const { store, actions } = setup();
    vi.mocked(pm().pickFolder).mockResolvedValue('/code/site');
    const before = store.getState().composerFocus;
    await actions.addFolder();
    expect(store.getState().activeProjectId).toBe('id:/code/site');
    expect(store.getState().view).toBe('chat');
    expect(store.getState().composerFocus).toBe(before + 1);
  });

  it('dropped folders become projects (the last one opens, focused); a dropped file is refused with a toast', async () => {
    const { store, host, actions } = setup();
    await actions.addFolders(['/code/a', '/Desktop/shot.png', '/code/b']);
    expect(host.calls.filter((c) => c.method === 'project.create').map((c) => (c.params as { path: string }).path)).toEqual(['/code/a', '/Desktop/shot.png', '/code/b']);
    expect(store.getState().projects['id:/code/a']).toBeDefined();
    expect(store.getState().activeProjectId).toBe('id:/code/b');
    expect(store.getState().composerFocus).toBe(1);
    const titles = useToasts.getState().items.map((t) => t.title);
    expect(titles).toContain("Couldn't add shot.png");
    expect(titles).toContain('Added 2 projects');
  });

  it('only files dropped: nothing opens, the toast says why', async () => {
    const { store, actions } = setup();
    await actions.addFolders(['/Desktop/shot.png']);
    expect(store.getState().activeProjectId).toBeNull();
    expect(useToasts.getState().items[0]).toMatchObject({ title: "Couldn't add shot.png", description: expect.stringMatching(/Only folders/) });
  });

  it('a folder dragged onto the sidebar is added (highlight while over); a drop with no path says so', () => {
    const client = createHost();
    vi.mocked(pm().pathForFile).mockImplementation((f: File) => `/code/${f.name}`);
    renderWithIdx(<Sidebar />, { client });
    const nav = screen.getByRole('navigation', { name: 'Sidebar' });
    const dt = { types: ['Files'], files: [new File([], 'site')], dropEffect: 'none' };
    fireEvent.dragEnter(nav, { dataTransfer: dt });
    expect(nav).toHaveAttribute('data-folder-drop', 'true');
    fireEvent.drop(nav, { dataTransfer: dt });
    expect(nav).not.toHaveAttribute('data-folder-drop');
    expect(client.calls).toContainEqual({ method: 'project.create', params: { path: '/code/site' } });
    vi.mocked(pm().pathForFile).mockReturnValue('');
    fireEvent.drop(nav, { dataTransfer: dt });
    expect(useToasts.getState().items.at(-1)?.title).toBe("Couldn't add that as a project");
  });

  it("Home's Projects owns its folder drops: the chat column around it never attaches them", () => {
    const client = createHost();
    vi.mocked(pm().pathForFile).mockImplementation((f: File) => `/code/${f.name}`);
    const outer = vi.fn();
    renderWithIdx(<HomeProjectsDrop onOuterDrop={outer} />, { client });
    const zone = screen.getByRole('region', { name: 'Projects' });
    fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [new File([], 'api')] } });
    expect(client.calls).toContainEqual({ method: 'project.create', params: { path: '/code/api' } });
    expect(outer).not.toHaveBeenCalled();
  });
});

describe('ticket 99: creating a chat', () => {
  it('New chat in this project puts the caret in the new chat', async () => {
    const { store, actions } = setup({ activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) } });
    expect(await actions.newSession()).toBeNull(); // ticket 166: a draft, the session comes with the first send
    expect(store.getState().activeSessionByProject.p1 ?? null).toBeNull();
    expect(store.getState().composerFocus).toBe(1);
  });

  it('⌘T on Home is New chat (the composer, ready), not a silent no-op', async () => {
    const { store, host, actions } = setup();
    expect(await actions.newSession()).toBeNull();
    expect(host.calls).toHaveLength(0);
    expect(store.getState().activeProjectId).toBeNull();
    expect(store.getState().composerFocus).toBe(1);
  });

  it('⌘K offers "New chat in this project" only with a project in front', async () => {
    const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) };
    const home = renderWithIdx(<CommandPalette />, { state: { paletteOpen: true, projects } });
    await home.user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'in this project');
    expect(screen.queryByRole('option', { name: /New chat in this project/ })).toBeNull();
    home.unmount();
    const inProject = renderWithIdx(<CommandPalette />, { state: { paletteOpen: true, projects, activeProjectId: 'p1' } });
    await inProject.user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'in this project');
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('New chat in this project');
  });
});

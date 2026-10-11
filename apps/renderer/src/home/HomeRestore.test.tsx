import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { createActions } from '../store/actions';
import { hydrate } from '../store/hydrate';
import { createIdxStore } from '../store/store';
import { HOME_TITLE } from './HomeHero';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { App } = await import('../app/App');

const p1 = makeProject({ id: 'p1', name: 'idx', kind: 'repo', lastOpenedAt: 2 });
const p2 = makeProject({ id: 'p2', name: 'website', kind: 'repo', lastOpenedAt: 1 });
const win = (projectIds: string[], activeProjectId: string | null) =>
  [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds, activeProjectId, layout: {} } as never];
const host = (windows: never[]) => createFakeHost({
  'project.list': () => [p1, p2], 'window.list': () => windows, 'profile.list': () => [makeProfile()],
  'session.list': ({ projectId }) => (projectId === 'p1' || projectId === undefined ? [makeSession({ id: 's1', projectId: 'p1', title: 'Refactor store' })] : []),
});

describe('restore (IDX-25)', () => {
  it('a fresh launch with nothing to restore (no window record) opens on Home, not the most recent project', async () => {
    const store = createIdxStore('w1');
    await hydrate(host([]), store);
    expect(store.getState().windowProjectIds).toEqual([]);
    expect(store.getState().activeProjectId).toBeNull();
  });
  it('a window record with no projects opens on Home', async () => {
    const store = createIdxStore('w1');
    await hydrate(host(win([], null)), store);
    expect(store.getState().activeProjectId).toBeNull();
  });
  it('a window with projects restores them as before, with its active tab', async () => {
    const store = createIdxStore('w1');
    await hydrate(host(win(['p1', 'p2'], 'p2')), store);
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']);
    expect(store.getState().activeProjectId).toBe('p2');
  });
  it('App: nothing to restore → Home with recents, the rail-only sidebar and an empty strip', async () => {
    mockMatchMedia(() => true);
    render(<App client={host([])} store={createIdxStore('w1')} />);
    expect(await screen.findByRole('heading', { name: HOME_TITLE })).toBeInTheDocument();
    expect(screen.queryByText('No projects yet')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Sessions' })).toHaveAttribute('data-home');
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(await screen.findByRole('button', { name: /Refactor store/ })).toBeInTheDocument();
  });
  it('App: a window with projects shows its project, not Home', async () => {
    mockMatchMedia(() => true);
    render(<App client={host(win(['p1'], 'p1'))} store={createIdxStore('w1')} />);
    expect(await screen.findByRole('tab', { name: /idx/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('heading', { name: HOME_TITLE })).toBeNull();
  });
});

describe('⌘W and closing tabs (IDX-25)', () => {
  const setup = (windowProjectIds: string[]) => {
    const store = createIdxStore('w1', {
      boot: { status: 'ready', error: null }, windowProjectIds, activeProjectId: 'p1', projects: { p1, p2 },
      activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
      rightPanel: { open: true, tab: 'files' },
    });
    return { store, actions: createActions(createFakeHost(), store) };
  };
  it('on the last tab ⌘W closes the session view first, then goes Home (the tab is kept, nothing archived)', () => {
    const { store, actions } = setup(['p1']);
    actions.closeSession();
    expect(store.getState().activeProjectId).toBe('p1');
    expect(store.getState().activeSessionByProject.p1).toBeNull();
    expect(store.getState().rightPanel.open).toBe(false);
    actions.closeSession();
    expect(store.getState().activeProjectId).toBeNull();
    expect(store.getState().windowProjectIds).toEqual(['p1']);
    expect(store.getState().projects.p1?.archived).toBe(false);
  });
  it('with other tabs open ⌘W never goes Home', () => {
    const { store, actions } = setup(['p1', 'p2']);
    actions.closeSession();
    actions.closeSession();
    expect(store.getState().activeProjectId).toBe('p1');
  });
  it('archiving the last tab leaves the window on Home', async () => {
    const store = createIdxStore('w1', { windowProjectIds: ['p1'], activeProjectId: 'p1', projects: { p1 } });
    const client = createFakeHost({ 'project.archive': () => ({ ...p1, archived: true }) });
    await createActions(client, store).archiveProject('p1');
    expect(store.getState().activeProjectId).toBeNull();
  });
  it('App: ⌘W twice on the only tab lands on Home with the composer focused', async () => {
    mockMatchMedia(() => true);
    const store = createIdxStore('w1');
    render(<App client={host(win(['p1'], 'p1'))} store={store} />);
    await screen.findByRole('tab', { name: /idx/ });
    act(() => { store.setState((s) => ({ activeSessionByProject: { ...s.activeSessionByProject, p1: 's1' } })); });
    act(() => { fireEvent.keyDown(window, { key: 'w', metaKey: true }); });
    expect(screen.queryByRole('heading', { name: HOME_TITLE })).toBeNull();
    act(() => { fireEvent.keyDown(window, { key: 'w', metaKey: true }); });
    expect(screen.getByRole('heading', { name: HOME_TITLE })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus());
  });
});

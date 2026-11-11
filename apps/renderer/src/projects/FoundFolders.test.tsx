import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FOUND_FOLDERS } from '@idx/protocol/config-found-folders';
import type { FoundListResult, LabRow } from '@idx/protocol/schemas';
import type { FoundFolder } from '../host/rpc';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { flagsLine } from './FoundFolders';
import { ACTION_COPY } from '#config';
import { ProjectsPage } from './ProjectsPage';
import { FoundFoldersDetail } from '../settings/labExtras';

const C = FOUND_FOLDERS.copy;
const now = Date.now();
const DAY = 86_400_000;
const LAB = FOUND_FOLDERS.labId;
const labRow = (state: LabRow['state']): LabRow => ({ id: LAB, name: 'Found folders', what: 'w', writes: 'Only its own list.', since: '0.1.57', ships: 'off', limited: { kind: 'cap', unit: 'folders', default: 100, min: 10, max: 1000 }, state, projects: [], cap: null });
const setLab = (state: LabRow['state']) => useLabsStore.setState({ snapshot: { features: [labRow(state)] }, load: 'ready' });
afterEach(() => useLabsStore.setState({ snapshot: null, load: 'loading' }));

const found = (path: string, over: Partial<FoundFolder> = {}): FoundFolder => ({
  path, kind: 'repo',
  card: {
    projectId: path, description: 'Alpha: a repo', descriptionSource: 'README.md', stack: ['TypeScript'], monorepo: false, git: true, remote: 'acme/alpha', branch: 'main', dirty: 0, unpushed: 0, chats: 0,
    lastActivityAt: now - 3 * DAY, lastActivitySource: 'chat', state: 'active', unsaved: false, unsavedReasons: [], suggestArchive: false, folderMissing: false, sampled: false, computedAt: now - 1000,
  },
  clis: [{ cli: 'grok', lastAt: now - 3 * DAY }, { cli: 'claude', lastAt: now - 5 * DAY }], lastActivityAt: now - 3 * DAY, lastActivitySource: 'cli', state: 'active', worktrees: [], duplicates: [], ...over,
});
const idle = { running: false, startedAt: now - 5000, finishedAt: now - 4000, dirsListed: 120, reading: 0, partial: false, skippedHuge: 0, error: null };
const list = (folders: FoundFolder[], over: Partial<FoundListResult> = {}): FoundListResult => ({ enabled: true, cap: null, folders, ignored: 0, scan: idle, ...over });
const ready = { recentLoad: { status: 'ready' as const, error: null } };

const folders = [
  found('/Users/r/code/alpha', { worktrees: [{ path: '/Users/r/wt/alpha-feat', branch: 'feat/two', lastAt: now - DAY }, { path: '/Users/r/code/alpha-wt1', branch: 'feat/one', lastAt: null }] }),
  found('/Users/r/old/beta-copy', { duplicates: [{ path: '/Users/r/code/beta', projectName: null }], clis: [], card: { ...found('x').card, projectId: '/Users/r/old/beta-copy', description: null } }),
  found('/Users/r/code/gamma', { duplicates: [{ path: '/Users/r/work/gamma', projectName: 'gamma' }] }),
];

describe('Found folders words (IDX-725)', () => {
  it('flags worktrees and a copy of the same repo, in plain words', () => {
    expect(flagsLine(folders[0]!)).toBe('2 worktrees');
    expect(flagsLine(folders[1]!)).toBe('Same repo as …/code/beta');
    expect(flagsLine(folders[2]!)).toBe('Same repo as project gamma');
    expect(flagsLine(found('/x', { worktrees: [{ path: '/w', branch: null, lastAt: null }] }))).toBe('1 worktree');
  });
});

describe('Projects page: Add project dialog lists Found folders (IDX-725, IDX-1165)', () => {
  it('opens only when asked: nothing is read or scanned before, and the old stored "found" tab opens the dialog', async () => {
    setLab('off');
    const client = createFakeHost({ 'found.list': () => list([]) });
    const { user } = renderWithIdx(<ProjectsPage />, { client, state: { ...ready, projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: now - 1000 }) }, sessions: { s: makeSession({ id: 's', projectId: 'p1' }) } } });
    expect(client.calls.some((c) => c.method === 'found.list' || c.method === 'found.scan' || c.method === 'project.create')).toBe(false);
    expect(screen.queryByRole('tab', { name: new RegExp(C.tab) })).toBeNull();
    await user.click(screen.getByTestId('projects-add'));
    expect(await screen.findByTestId('projects-add-dialog')).toBeInTheDocument();
    await waitFor(() => expect(client.calls.some((c) => c.method === 'found.list')).toBe(true));
    expect(client.calls.some((c) => c.method === 'project.create')).toBe(false);
  });

  it('lists what each folder is, the CLIs, worktrees grouped and duplicates flagged; adds nothing by itself', async () => {
    setLab('on');
    const client = createFakeHost({ 'found.list': () => list(folders) });
    const { user } = renderWithIdx(<ProjectsPage />, { client, state: { ...ready, projects: {}, sessions: {} } });
    await user.click(await screen.findByRole('button', { name: ACTION_COPY.addFolder }));
    const row = (p: string) => document.querySelector(`[data-found-row="${p}"]`) as HTMLElement;
    await waitFor(() => expect(row('/Users/r/code/alpha')).toBeTruthy());
    expect(screen.getAllByTestId('found-folder-row')).toHaveLength(3);
    expect(client.calls.some((c) => c.method === 'found.list' && (c.params as { kick?: boolean }).kick === true)).toBe(true); // opening it may start the pass the app already runs
    expect(client.calls.some((c) => c.method === 'project.create')).toBe(false); // never adds a folder by itself
    expect(row('/Users/r/code/alpha')).toHaveTextContent('Alpha: a repo');
    expect(row('/Users/r/code/alpha')).toHaveTextContent('2 worktrees');
    expect(row('/Users/r/code/alpha').querySelector('[data-found-clis]')).toHaveAttribute('data-found-clis', 'grok,claude');
    expect(row('/Users/r/old/beta-copy')).toHaveTextContent('Same repo as …/code/beta');
    expect(row('/Users/r/old/beta-copy')).not.toHaveTextContent(PROJECT_NO_DESC); // IDX-1183 r2: no filler line
    expect(row('/Users/r/code/gamma')).toHaveTextContent('Same repo as project gamma');
    // worktrees are grouped under their repo, never rows of their own, and open on a click
    expect(document.querySelector('[data-found-row="/Users/r/wt/alpha-feat"]')).toBeNull();
    expect(document.querySelector('[data-found-worktrees]')).toBeNull();
    await user.click(within(row('/Users/r/code/alpha')).getByRole('button', { name: /2 worktrees/ }));
    const wts = document.querySelector('[data-found-worktrees="/Users/r/code/alpha"]') as HTMLElement;
    expect(wts).toHaveTextContent('feat/two');
    expect(wts).toHaveTextContent('feat/one');
  });

  it('an empty list says so in the spec words', async () => {
    setLab('on');
    renderWithIdx(<ProjectsPage />, { client: createFakeHost({ 'found.list': () => list([]) }), state: { ...ready, projects: {}, sessions: {}, projectsLegacyTab: 'found' } });
    expect(await screen.findByText('No other project folders found.')).toBeInTheDocument();
  });

  it('Add as project is the same project.create as Add folder; Ignore, Ignore parent, Show in Finder and Restore do what they say and nothing else', async () => {
    setLab('on');
    let ignored = 0;
    const client = createFakeHost({
      'found.list': () => list(folders, { ignored }),
      'project.create': (p) => makeProject({ id: 'new', name: 'alpha', path: (p as { path: string }).path }),
      'found.ignore': (p) => { ignored++; return list(folders.filter((f) => f.path !== (p as { path: string }).path), { ignored }); },
      'found.restore': () => { ignored = 0; return list(folders); },
    });
    const { user } = renderWithIdx(<><ProjectsPage /><ToastViewport /></>, { client, state: { ...ready, projects: {}, sessions: {}, projectsLegacyTab: 'found' } });
    const row = async (p: string) => { await waitFor(() => expect(document.querySelector(`[data-found-row="${p}"]`)).toBeTruthy()); return document.querySelector(`[data-found-row="${p}"]`) as HTMLElement; };
    await user.click(within(await row('/Users/r/code/alpha')).getByRole('button', { name: 'Add as project: alpha' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'project.create')).toEqual([{ method: 'project.create', params: { path: '/Users/r/code/alpha' } }]));
    await user.click(within(await row('/Users/r/code/gamma')).getByRole('button', { name: 'Show in Finder: gamma' }));
    expect(pm().revealInFinder).toHaveBeenCalledWith('/Users/r/code/gamma');
    await user.click(within(await row('/Users/r/code/gamma')).getByRole('button', { name: 'Ignore: gamma' }));
    await waitFor(() => expect(document.querySelector('[data-found-row="/Users/r/code/gamma"]')).toBeNull());
    expect(client.calls.filter((c) => c.method === 'found.ignore').at(-1)).toEqual({ method: 'found.ignore', params: { path: '/Users/r/code/gamma' } });
    await user.click(within(await row('/Users/r/old/beta-copy')).getByRole('button', { name: /Found folder actions/ }));
    await user.click(await screen.findByRole('menuitem', { name: C.ignoreParent }));
    expect(client.calls.filter((c) => c.method === 'found.ignore').at(-1)).toEqual({ method: 'found.ignore', params: { path: '/Users/r/old/beta-copy', scope: 'parent' } });
    expect(await screen.findByText(C.ignored(2))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: C.restoreIgnored }));
    await waitFor(() => expect(document.querySelector('[data-found-row="/Users/r/code/gamma"]')).toBeTruthy());
    // nothing here asked the host for anything that writes a folder
    const allowed = new Set(['found.list', 'found.config', 'project.create', 'found.ignore', 'found.restore', 'project.cards', 'project.list', 'session.list', 'settings.get']);
    expect(client.calls.map((c) => c.method).filter((m) => !allowed.has(m))).toEqual([]);
  });

  it('Scan now asks the host; while a pass runs the page asks again and says how far it is; a stopped pass says so', async () => {
    setLab('on');
    let calls = 0;
    const running = { ...idle, running: true, dirsListed: 300, finishedAt: null };
    const client = createFakeHost({
      'found.list': () => { calls++; return calls < 3 ? list([], { scan: running }) : list([found('/Users/r/code/alpha')], { scan: { ...idle, partial: true } }); },
      'found.scan': () => list([], { scan: running }),
    });
    renderWithIdx(<ProjectsPage />, { client, state: { ...ready, projects: {}, sessions: {}, projectsLegacyTab: 'found' } });
    expect(await screen.findByText(C.scanning(300))).toBeInTheDocument();
    expect(document.querySelector('[data-found-scan]')).toBeNull(); // one state at a time: while it looks, no Scan now button
    await waitFor(() => expect(document.querySelector('[data-found-row="/Users/r/code/alpha"]')).toBeTruthy(), { timeout: FOUND_FOLDERS.renderer.pollMs * 4 + 3000 });
    expect(document.querySelector('[data-found-partial]')).toHaveTextContent(C.partial);
    expect(document.querySelector('[data-found-scan]')).not.toBeDisabled();
  });

  it('a Limited switch says how many are shown; an empty finished pass says so', async () => {
    setLab('limited');
    const client = createFakeHost({ 'found.list': () => list([], { cap: 100 }) });
    renderWithIdx(<ProjectsPage />, { client, state: { ...ready, projects: {}, sessions: {}, projectsLegacyTab: 'found' } });
    expect(await screen.findByText(C.limited(100))).toBeInTheDocument();
    expect(await screen.findByText(C.empty)).toBeInTheDocument();
  });
});

describe('Found folders settings: roots, excludes, depth (IDX-785)', () => {
  it('shows the stored values, saves what is typed, and resets to the default', async () => {
    setLab('off');
    let cfg = { roots: ['~'], excludes: ['Library', 'node_modules'], depth: 4, isDefault: true };
    const client = createFakeHost({
      'found.list': () => list([]),
      'found.config': () => cfg,
      'found.setConfig': (p) => { const q = p as { roots?: string[]; excludes?: string[]; depth?: number; reset?: boolean }; cfg = q.reset ? { roots: ['~'], excludes: ['Library', 'node_modules'], depth: 4, isDefault: true } : { roots: q.roots ?? cfg.roots, excludes: q.excludes ?? cfg.excludes, depth: q.depth ?? cfg.depth, isDefault: false }; return cfg; },
    });
    const { user } = renderWithIdx(<><FoundFoldersDetail /><ToastViewport /></>, { client });
    const roots = await waitFor(() => { const el = document.querySelector('[data-found-roots]') as HTMLTextAreaElement | null; expect(el).toBeTruthy(); expect(el!.value).toBe('~'); return el!; });
    await user.clear(roots);
    await user.type(roots, '~/code');
    await user.click(document.querySelector('[data-found-save]') as HTMLElement);
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'found.setConfig').at(-1)).toEqual({ method: 'found.setConfig', params: { roots: ['~/code'], excludes: ['Library', 'node_modules'], depth: 4 } }));
    await waitFor(() => expect(document.querySelector('[data-found-reset]')).not.toBeDisabled());
    await user.click(document.querySelector('[data-found-reset]') as HTMLElement);
    await waitFor(() => expect((document.querySelector('[data-found-roots]') as HTMLTextAreaElement).value).toBe('~'));
  });
});

const PROJECT_NO_DESC = 'No description';

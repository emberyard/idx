import { getPreloadMock as pm } from '../test/preloadMock';
import { FILES_PANEL, LAYOUT } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../test/resizeObserver';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre class="shiki">${c}</pre>` }));
const { FilesView } = await import('./FilesView');

// The markdown preview is a lazy chunk (react-markdown + remark). Its first import in a worker is a
// cold transform that can take seconds when the machine is busy (e.g. a build running alongside), so
// warm it once here and give the render itself a generous wait instead of the 1s default.
const LAZY_RENDER_TIMEOUT_MS = 10_000;
beforeAll(async () => { await import('../chat/Markdown'); }, 30_000);

const tree = [
  { name: 'src', path: 'src', kind: 'dir' as const, children: [{ name: 'greet.js', path: 'src/greet.js', kind: 'file' as const }] },
  { name: 'README.md', path: 'README.md', kind: 'file' as const },
  { name: 'shot.png', path: 'shot.png', kind: 'file' as const },
  { name: '.env.example', path: '.env.example', kind: 'file' as const },
];
const state = { projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) } };

describe('FilesView', () => {
  it('the preview is the one file viewer: name, path, kind and the shared actions', async () => {
    const client = createFakeHost({ 'files.tree': () => tree, 'files.read': () => ({ kind: 'text', text: 'x' }) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: 'README.md' }));
    expect(await screen.findByTestId('file-view')).toHaveAttribute('data-kind', 'markdown');
    for (const name of ['Reveal in Finder', 'Open in Cursor', 'Copy path']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy path' }));
    expect(await navigator.clipboard.readText()).toBe('/work/idx/README.md');
  });
  it('a file this chat wrote shows Changes beside Preview and Raw', async () => {
    const abs = '/work/idx/README.md';
    const messages = [
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('write')], ts: 1 }),
      makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: abs, content: '# Hi' } }], ts: 2 }),
    ];
    const client = createFakeHost({ 'files.tree': () => tree, 'files.read': () => ({ kind: 'text', text: '# Hi\n' }) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state: {
      ...state,
      activeProjectId: 'p1',
      activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) },
      messages: { s1: messages },
    } });
    await user.click(await screen.findByRole('treeitem', { name: 'README.md' }));
    const view = await screen.findByTestId('file-view');
    expect(within(view).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Preview', 'Raw', 'Changes']);
  });
  it('loading → error → retry', async () => {
    let fail = true;
    const client = createFakeHost({ 'files.tree': () => (fail ? Promise.reject(new Error('EACCES')) : tree) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    expect(screen.getByRole('status', { name: 'Loading files' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('EACCES');
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('tree', { name: 'Project files' })).toBeInTheDocument();
  });
  it('empty project', async () => {
    renderWithIdx(<FilesView projectId="p1" />, { state });
    expect(await screen.findByText('Folder is empty')).toBeInTheDocument();
  });
  it('opens code, markdown and images; reveals in Finder; refreshes on files.changed', async () => {
    const client = createFakeHost({
      'files.tree': () => tree,
      'files.read': ({ path }) => ({ kind: 'text', text: path === 'README.md' ? '# IDX' : 'export const hi = 1' }),
    });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: 'src' }));
    await user.click(screen.getByRole('treeitem', { name: 'greet.js' }));
    expect(await screen.findByTestId('code-block', {}, { timeout: LAZY_RENDER_TIMEOUT_MS })).toHaveTextContent('export const hi = 1');
    await user.click(screen.getByRole('treeitem', { name: 'README.md' }));
    expect(await screen.findByRole('heading', { name: 'IDX' }, { timeout: LAZY_RENDER_TIMEOUT_MS })).toBeInTheDocument();
    await user.click(screen.getByRole('treeitem', { name: 'shot.png' }));
    expect(await screen.findByRole('img', { name: 'Preview of shot.png' })).toHaveAttribute('src', 'idx-file://local/work/idx/shot.png');
    await user.click(screen.getByRole('button', { name: 'Reveal in Finder' }));
    expect(pm().revealInFinder).toHaveBeenCalledWith('/work/idx/shot.png');
    await user.click(screen.getByRole('button', { name: 'Open in Cursor' }));
    expect(pm().openInEditor).toHaveBeenCalledWith('/work/idx/shot.png', 'cursor');
    const before = client.calls.filter((c) => c.method === 'files.tree').length;
    act(() => client.emit('files.changed', { root: '/work/idx', changes: [{ type: 'add', path: 'new.txt' }] }));
    act(() => client.emit('files.changed', { root: '/work/idx', changes: [{ type: 'add', path: 'two.txt' }] }));
    expect(await screen.findByRole('treeitem', { name: 'new.txt' })).toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: 'two.txt' })).toBeInTheDocument();
    expect(client.calls.filter((c) => c.method === 'files.tree').length).toBe(before);
    expect(client.calls).toContainEqual({ method: 'files.watch', params: { root: '/work/idx', on: true, owner: expect.any(String) } });
  }, LAZY_RENDER_TIMEOUT_MS * 3);
  it('loads directory children one level at a time when the host sends a flat listing', async () => {
    const client = createFakeHost({
      'files.tree': ({ dir }) => (dir === 'src'
        ? [{ name: 'greet.js', path: 'src/greet.js', kind: 'file' as const }]
        : [{ name: 'src', path: 'src', kind: 'dir' as const }]),
    });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: 'src' }));
    expect(await screen.findByRole('treeitem', { name: 'greet.js' })).toBeInTheDocument();
    expect(client.calls).toContainEqual({ method: 'files.tree', params: { root: '/work/idx', dir: 'src' } });
  });
  it('binary and too-large files get a clear message (too large offers the editor)', async () => {
    const client = createFakeHost({
      'files.tree': () => [{ name: 'a.bin', path: 'a.bin', kind: 'file' as const }, { name: 'big.log', path: 'big.log', kind: 'file' as const }],
      'files.read': ({ path }) => (path === 'a.bin' ? { kind: 'binary', mime: 'application/octet-stream', size: 4 } : { kind: 'too_large', size: 9_000_000 }),
    });
    const { user, unmount } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: 'a.bin' }));
    expect(await screen.findByText('No preview for this file type')).toBeInTheDocument();
    await user.click(screen.getByRole('treeitem', { name: 'big.log' }));
    expect(await screen.findByText(/Too large to preview/)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Open in Cursor' }));
    expect(pm().openInEditor).toHaveBeenCalledWith('/work/idx/big.log', 'cursor');
    unmount();
    expect(client.calls).toContainEqual({ method: 'files.watch', params: { root: '/work/idx', on: false, owner: expect.any(String) } });
  });
  it('IDX-1196: unmount before the watch starts does not turn it off until that start finishes', async () => {
    let release: (v: { fallback: null }) => void = () => {};
    const client = createFakeHost({
      'files.tree': () => [],
      'files.watch': (p) => (p.on ? new Promise((res) => { release = res; }) : { fallback: null }),
    });
    const { unmount } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    const ons = () => client.calls.filter((c) => c.method === 'files.watch').map((c) => (c.params as { on: boolean }).on);
    await waitFor(() => expect(ons()).toEqual([true]));
    unmount();
    expect(ons()).toEqual([true]);
    release({ fallback: null });
    await waitFor(() => expect(ons()).toEqual([true, false]));
  });
  it('special files (kind other) are listed but not openable', async () => {
    const client = createFakeHost({ 'files.tree': () => [{ name: 'dev.sock', path: 'dev.sock', kind: 'other' as const }] });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    const item = await screen.findByRole('treeitem', { name: 'dev.sock' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    await user.click(item);
    expect(client.calls.some((c) => c.method === 'files.read')).toBe(false);
    expect(screen.getByText(FILES_PANEL.copy.noFileTitle)).toBeInTheDocument();
  });
});

describe('FilesView placement (IDX-15)', () => {
  const client = () => createFakeHost({ 'files.tree': () => tree, 'files.read': () => ({ kind: 'text', text: 'export const hi = 1' }) });
  let ro: ReturnType<typeof installResizeObserver>;
  afterEach(() => ro.restore());

  it('tree first on the left; the preview pane is a page empty state with its next action until a file is picked (IDX-1178 RP3)', async () => {
    ro = installResizeObserver();
    const withReadme = createFakeHost({ 'files.tree': () => [...tree, { name: 'README.md', path: 'README.md', kind: 'file' }], 'files.read': () => ({ kind: 'text', text: '# hi' }) });
    renderWithIdx(<FilesView projectId="p1" />, { client: withReadme, state });
    const treeEl = await screen.findByRole('tree', { name: 'Project files' });
    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(treeEl.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(preview).getByText(FILES_PANEL.copy.noFileTitle)).toBeInTheDocument();
    expect(await within(preview).findByTestId('files-open-readme')).toHaveTextContent('Open README.md');
  });

  it('narrow panel: the tree fills it; picking a file replaces the tree with the preview and a back control', async () => {
    ro = installResizeObserver();
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: client(), state });
    await screen.findByRole('tree', { name: 'Project files' });
    ro.resizeAll(LAYOUT.filesSplitMinWidth - 100);
    expect(screen.queryByRole('region', { name: 'Preview' })).toBeNull();
    await user.click(screen.getByRole('treeitem', { name: 'README.md' }));
    expect(screen.getByRole('region', { name: 'Preview' })).toBeInTheDocument();
    expect(screen.queryByRole('tree', { name: 'Project files' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back to files' }));
    expect(screen.getByRole('tree', { name: 'Project files' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Preview' })).toBeNull();
    expect(screen.getByRole('treeitem', { name: 'README.md' })).toHaveAttribute('aria-selected', 'true');
  });

  it('wide panel shows tree and preview side by side with no back control', async () => {
    ro = installResizeObserver();
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: client(), state });
    await screen.findByRole('tree', { name: 'Project files' });
    ro.resizeAll(LAYOUT.filesSplitMinWidth + 100);
    await user.click(screen.getByRole('treeitem', { name: 'README.md' }));
    expect(screen.getByRole('tree', { name: 'Project files' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Preview' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to files' })).toBeNull();
  });
});

import { getPreloadMock as pm } from '../test/preloadMock';
import { VIEWER } from '@idx/protocol/config-viewer';
import { FILES_PANEL, LAYOUT } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../test/resizeObserver';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';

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
    await user.click(screen.getByTestId('file-open-in'));
    for (const name of ['Open with default app', 'Reveal in Finder', 'Copy path']) expect(await screen.findByRole('menuitem', { name })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Copy path' }));
    expect(await navigator.clipboard.readText()).toBe('/work/idx/README.md');
  });
  it('a file this chat wrote offers its source and what changed', async () => {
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
    // ticket 1899: one toolbar; Raw is the source button, Changes is in the versions menu
    expect(within(view).getByRole('button', { name: VIEWER.copy.source })).toBeInTheDocument();
    await user.click(within(view).getByTestId('file-versions'));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: VIEWER.copy.whatChanged }));
    expect(screen.getByTestId('file-changes')).toBeInTheDocument();
  });
  it('loading → error → retry', async () => {
    let fail = true;
    const client = createFakeHost({ 'files.tree': () => (fail ? Promise.reject(new Error('EACCES')) : tree) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    expect(screen.getByRole('status', { name: 'Loading files' })).toBeInTheDocument();
    // ticket 1350: the code becomes plain words; the code itself never reaches the screen
    expect(await screen.findByRole('alert')).toHaveTextContent('That file or folder is not allowed for this app.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('EACCES');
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
    expect(await screen.findByRole('img', { name: 'Preview of shot.png' })).toHaveAttribute('src', expect.stringMatching(/^idx-file:\/\/local\/work\/idx\/shot\.png\?v=/)); // ticket 1899: ?v= redraws a changed file
    await user.click(screen.getByTestId('file-open-in'));
    await user.click(await screen.findByRole('menuitem', { name: 'Reveal in Finder' }));
    expect(pm().revealInFinder).toHaveBeenCalledWith('/work/idx/shot.png');
    await user.click(screen.getByTestId('file-open-in'));
    await user.click(await screen.findByRole('menuitem', { name: 'Open with default app' }));
    expect(pm().openInEditor).toHaveBeenCalledWith('/work/idx/shot.png', 'default');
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
    // ticket 1247: a file with no preview says so and offers ways to open it; nothing opens by itself.
    expect(await screen.findByTestId('file-no-preview')).toHaveTextContent('BIN files are not shown inside the app');
    expect(pm().openInEditor).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('open-default'));
    expect(pm().openInEditor).toHaveBeenCalledWith('/work/idx/a.bin', 'default');
    vi.mocked(pm().openInEditor).mockClear();
    await user.click(screen.getByRole('treeitem', { name: 'big.log' }));
    expect(await screen.findByText(/Too large to preview/)).toBeInTheDocument();
    await user.click(await screen.findByTestId('open-default'));
    expect(pm().openInEditor).toHaveBeenCalledWith('/work/idx/big.log', 'default');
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
  it('rows carry file-type icons; a folder swaps to its open icon when expanded (ticket 1777)', async () => {
    const client = createFakeHost({ 'files.tree': ({ dir }: { dir?: string }) => (dir === 'src' ? [{ name: 'greet.js', path: 'src/greet.js', kind: 'file' as const }] : tree) as never });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    const icon = (name: string) => within(screen.getByRole('treeitem', { name })).getByTestId('file-icon').getAttribute('data-icon');
    await screen.findByRole('treeitem', { name: 'src' });
    expect(icon('src')).toBe('folder-src');
    expect(icon('README.md')).toBe('readme');
    expect(icon('shot.png')).toBe('image');
    await user.click(screen.getByRole('treeitem', { name: 'src' }));
    await screen.findByRole('treeitem', { name: 'greet.js' });
    expect(icon('src')).toBe('folder-src-open');
    expect(icon('greet.js')).toBe('javascript');
  });
  it('special files (kind other) are listed but not openable', async () => {
    const client = createFakeHost({ 'files.tree': () => [{ name: 'dev.sock', path: 'dev.sock', kind: 'other' as const }] });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    const item = await screen.findByRole('treeitem', { name: 'dev.sock' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    await user.click(item);
    expect(client.calls.some((c) => c.method === 'files.read')).toBe(false);
    expect(screen.getByTestId('files-slim-hint')).toBeInTheDocument();
  });
});

describe('FilesView placement (IDX-15)', () => {
  const client = () => createFakeHost({ 'files.tree': () => tree, 'files.read': () => ({ kind: 'text', text: 'export const hi = 1' }) });
  let ro: ReturnType<typeof installResizeObserver>;
  afterEach(() => ro.restore());

  it('with no file open the tree fills the panel (no preview pane), a slim hint and the README action under it (ticket 1778)', async () => {
    ro = installResizeObserver();
    const withReadme = createFakeHost({ 'files.tree': () => [...tree, { name: 'README.md', path: 'README.md', kind: 'file' }], 'files.read': () => ({ kind: 'text', text: '# hi' }) });
    renderWithIdx(<FilesView projectId="p1" />, { client: withReadme, state });
    await screen.findByRole('tree', { name: 'Project files' });
    ro.resizeAll(LAYOUT.filesSplitMinWidth + 100);
    expect(screen.queryByRole('region', { name: 'Preview' })).toBeNull();
    expect(screen.getByTestId('files-tree-column')).toHaveAttribute('data-tree-full');
    expect(screen.queryByRole('separator', { name: FILES_PANEL.resizeTree })).toBeNull();
    const hint = screen.getByTestId('files-slim-hint');
    expect(hint).toHaveTextContent(FILES_PANEL.copy.noFileHint);
    expect(await within(hint).findByTestId('files-open-readme')).toHaveTextContent('Open README.md');
  });

  it('a picked file brings the preview back beside a tree with a divider; the width is clamped and kept per project (ticket 1778)', async () => {
    ro = installResizeObserver();
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: client(), state });
    await screen.findByRole('tree', { name: 'Project files' });
    ro.resizeAll(LAYOUT.filesSplitMinWidth + 100);
    await user.click(screen.getByRole('treeitem', { name: 'README.md' }));
    const col = screen.getByTestId('files-tree-column');
    expect(col).not.toHaveAttribute('data-tree-full');
    expect(col.style.width).toBe(`${FILES_PANEL.tree.default}px`);
    const bar = screen.getByRole('separator', { name: FILES_PANEL.resizeTree });
    expect(bar).toHaveAttribute('aria-valuemin', String(FILES_PANEL.tree.min));
    expect(bar).toHaveAttribute('aria-valuemax', String(FILES_PANEL.tree.max));
    bar.focus();
    await user.keyboard('{Home}');
    expect(col.style.width).toBe(`${FILES_PANEL.tree.min}px`);
    expect(usePrefs.getState().filesTreeWidth.p1).toBe(FILES_PANEL.tree.min);
    await user.keyboard('{End}');
    expect(col.style.width).toBe(`${FILES_PANEL.tree.max}px`);
    await user.dblClick(bar);
    expect(col.style.width).toBe(`${FILES_PANEL.tree.default}px`);
    expect(usePrefs.getState().filesTreeWidth.p1).toBeUndefined();
    // back to the tree alone: the preview goes, the tree fills the panel again
    await user.click(within(screen.getByTestId('files-breadcrumb')).getByRole('button', { name: 'Files' }));
    expect(screen.getByTestId('files-tree-column')).toHaveAttribute('data-tree-full');
  });

  it('narrow panel: the tree fills it; picking a file replaces the tree with the preview and a breadcrumb back (ticket 1247 r2)', async () => {
    ro = installResizeObserver();
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: client(), state });
    await screen.findByRole('tree', { name: 'Project files' });
    ro.resizeAll(LAYOUT.filesSplitMinWidth - 100);
    expect(screen.queryByRole('region', { name: 'Preview' })).toBeNull();
    await user.click(screen.getByRole('treeitem', { name: 'README.md' }));
    expect(screen.getByRole('region', { name: 'Preview' })).toBeInTheDocument();
    expect(screen.queryByRole('tree', { name: 'Project files' })).toBeNull();
    await user.click(within(screen.getByTestId('files-breadcrumb')).getByRole('button', { name: 'Files' }));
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

describe('ticket 1247 r2: Files is an explorer', () => {
  it('files this chat changed carry a mark in the tree, and folders holding one a dot', async () => {
    const client = createFakeHost({ 'files.tree': ({ dir }: { dir?: string }) => (dir === 'src' ? [{ name: 'greet.js', path: 'src/greet.js', kind: 'file' as const }] : tree) as never, 'files.read': () => ({ kind: 'text', text: 'x' }) });
    const messages = [makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'files_changed', files: [{ path: '/work/idx/src/greet.js', add: 1, del: 0 }] }] as never, ts: 1 })];
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state: { ...state, activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, messages: { s1: messages } } as never });
    const src = await screen.findByRole('treeitem', { name: /src/ });
    expect(src.querySelector('[data-changed-mark="dir"]')).not.toBeNull();
    expect(screen.getByRole('treeitem', { name: 'README.md' }).querySelector('[data-changed-mark]')).toBeNull();
    await user.click(src);
    const file = await screen.findByRole('treeitem', { name: /greet\.js/ });
    expect(file.querySelector('[data-changed-mark="file"]')).toHaveTextContent(FILES_PANEL.copy.changedLetter);
  });
  it('a code preview has the Wrap switch (on by default, remembered) and one Open in… menu', async () => {
    const client = createFakeHost({ 'files.tree': () => [{ name: 'a.ts', path: 'a.ts', kind: 'file' as const }], 'files.read': () => ({ kind: 'text', text: 'const a = 1;' }) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: 'a.ts' }));
    await screen.findByTestId('file-view');
    // ticket 1899: Wrap is a row of the one menu
    await user.click(screen.getByTestId('file-open-in'));
    const wrap = await screen.findByRole('menuitemcheckbox', { name: VIEWER.copy.wrap });
    expect(wrap).toHaveAttribute('aria-checked', 'true');
    await user.click(wrap);
    expect(localStorage.getItem('idx:files:wrap')).toBe('0');
    await user.click(screen.getByTestId('file-open-in'));
    expect(await screen.findByRole('menuitemcheckbox', { name: VIEWER.copy.wrap })).toHaveAttribute('aria-checked', 'false');
    await user.keyboard('{Escape}');
    expect(screen.getAllByTestId('file-open-in')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Reveal in Finder' })).toBeNull();
  });
  it('a PDF shows its first page from the system thumbnailer on the open-elsewhere card', async () => {
    vi.mocked(pm().fileThumbnail).mockResolvedValueOnce('data:image/png;base64,AA');
    const client = createFakeHost({ 'files.tree': () => [{ name: 'spec.pdf', path: 'spec.pdf', kind: 'file' as const }] });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: 'spec.pdf' }));
    expect(await screen.findByTestId('file-thumbnail')).toHaveAttribute('src', 'data:image/png;base64,AA');
    expect(pm().fileThumbnail).toHaveBeenCalledWith('/work/idx/spec.pdf');
  });
});

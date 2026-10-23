import { getPreloadMock as pm } from '../test/preloadMock';
import { LAYOUT } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../test/resizeObserver';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre class="shiki">${c}</pre>` }));
const { FilesView, previewKind } = await import('./FilesView');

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
  it('preview header: labelled icon actions with tooltips, plus Copy path', async () => {
    const client = createFakeHost({ 'files.tree': () => tree, 'files.read': () => ({ kind: 'text', text: 'x' }) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: 'README.md' }));
    await user.keyboard('{Shift}'); // keyboard focus shows a tooltip; focus handed back after a mouse click does not (ticket 204)
    for (const name of ['Reveal in Finder', 'Open in Cursor', 'Copy path']) {
      act(() => screen.getByRole('button', { name }).focus());
      expect(screen.getByRole('tooltip')).toHaveTextContent(name);
    }
    await user.click(screen.getByRole('button', { name: 'Copy path' }));
    expect(await navigator.clipboard.readText()).toBe('/work/idx/README.md');
  });
  it('classifies previews', () => {
    expect(previewKind('a.md')).toBe('markdown');
    expect(previewKind('a.MOV')).toBe('video');
    expect(previewKind('a.pdf')).toBe('pdf');
    expect(previewKind('a.ts')).toBe('code');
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
    expect(await screen.findByText('No files here yet')).toBeInTheDocument();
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
    expect(screen.getByRole('img', { name: 'shot.png' })).toHaveAttribute('src', 'idx-file://local/work/idx/shot.png');
    await user.click(screen.getByRole('button', { name: 'Reveal in Finder' }));
    expect(pm().revealInFinder).toHaveBeenCalledWith('/work/idx/shot.png');
    await user.click(screen.getByRole('button', { name: 'Open in Cursor' }));
    expect(pm().openInEditor).toHaveBeenCalledWith('/work/idx/shot.png', 'cursor');
    const before = client.calls.filter((c) => c.method === 'files.tree').length;
    act(() => client.emit('files.changed', { root: '/work/idx', changes: [{ type: 'add', path: 'new.txt' }] }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'files.tree').length).toBe(before + 1));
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
    expect(await screen.findByText('Binary file')).toBeInTheDocument();
    await user.click(screen.getByRole('treeitem', { name: 'big.log' }));
    expect(await screen.findByText('Too large to preview')).toBeInTheDocument();
    const big = screen.getByText('Too large to preview').closest('[role=status]') as HTMLElement;
    await user.click(await within(big).findByRole('button', { name: 'Open in Cursor' }));
    expect(pm().openInEditor).toHaveBeenCalledWith('/work/idx/big.log', 'cursor');
    unmount();
    expect(client.calls).toContainEqual({ method: 'files.watch', params: { root: '/work/idx', on: false, owner: expect.any(String) } });
  });
  it('special files (kind other) are listed but not openable', async () => {
    const client = createFakeHost({ 'files.tree': () => [{ name: 'dev.sock', path: 'dev.sock', kind: 'other' as const }] });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    const item = await screen.findByRole('treeitem', { name: 'dev.sock' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    await user.click(item);
    expect(client.calls.some((c) => c.method === 'files.read')).toBe(false);
    expect(screen.getByText('Pick a file to preview')).toBeInTheDocument();
  });
});

describe('FilesView placement (IDX-15)', () => {
  const client = () => createFakeHost({ 'files.tree': () => tree, 'files.read': () => ({ kind: 'text', text: 'export const hi = 1' }) });
  let ro: ReturnType<typeof installResizeObserver>;
  afterEach(() => ro.restore());

  it('tree first on the left; the preview pane holds one muted line until a file is picked', async () => {
    ro = installResizeObserver();
    renderWithIdx(<FilesView projectId="p1" />, { client: client(), state });
    const treeEl = await screen.findByRole('tree', { name: 'Project files' });
    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(treeEl.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const hint = within(preview).getByText('Pick a file to preview');
    expect(hint.tagName).toBe('P');
    expect(hint).toHaveClass('text-muted-foreground');
    expect(within(preview).queryByRole('status')).toBeNull(); // no big EmptyState block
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

import { FILE_OPEN, FILES_PANEL } from '#config';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useFilesReveal } from '../files/filesReveal';
import { fileMenu, openFile, type FileOpenDeps } from '../files/openFile';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { resetFoldMemoryForTests } from '../store/foldMemory';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import type { FileNode } from '../host/rpc';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { FilesView } = await import('./FilesView');

// Tickets 1784 (reveal the open file, sticky folder rows, indent guides), 1785 (compact folders) and 1786 (the filter).
const ROOT = '/work/idx';
const state = { projects: { p1: makeProject({ id: 'p1', path: ROOT }) } };
const f = (path: string): FileNode => ({ name: path.split('/').at(-1)!, path, kind: 'file' });
const d = (path: string): FileNode => ({ name: path.split('/').at(-1)!, path, kind: 'dir' });
const LISTS: Record<string, FileNode[]> = {
  '': [d('src'), d('apps'), f('README.md')],
  src: [d('src/lib'), f('src/x.ts')],
  'src/lib': [f('src/lib/deep.ts'), f('src/lib/other.ts')],
  apps: [d('apps/host')],
  'apps/host': [d('apps/host/src')],
  'apps/host/src': [d('apps/host/src/files')],
  'apps/host/src/files': [f('apps/host/src/files/a.ts'), f('apps/host/src/files/b.ts')],
};
const host = (extra: Parameters<typeof createFakeHost>[0] = {}) => createFakeHost({ 'files.tree': ({ dir }) => LISTS[dir ?? ''] ?? [], ...extra });
const deps = (over: Partial<FileOpenDeps> = {}): FileOpenDeps => ({ actions: { openPanel: vi.fn(), openFileInPanel: vi.fn(), openUrlInPanel: vi.fn() }, chat: null, projectId: 'p1', root: ROOT, ...over });

beforeEach(() => { resetFoldMemoryForTests(); useFilesReveal.setState({ at: null }); act(() => { usePrefs.getState().update({ ...DEFAULT_PREFS }); }); });

describe('IDX-1784: reveal the open file', () => {
  it('a file opened from anywhere opens its folders and marks its row, without opening a preview', async () => {
    renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await screen.findByRole('treeitem', { name: 'README.md' });
    act(() => { openFile(deps(), { abs: `${ROOT}/src/lib/deep.ts` }, { way: 'idx' }); });
    const row = await screen.findByRole('treeitem', { name: 'deep.ts' });
    expect(row).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('treeitem', { name: 'src' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('region', { name: 'Preview' })).toBeNull();
  });
  it('the Files menu switch turns it off (the file opens, the tree stays as it was)', async () => {
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await screen.findByRole('treeitem', { name: 'README.md' });
    await user.click(screen.getByTestId('files-options'));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: FILES_PANEL.copy.autoReveal }));
    expect(usePrefs.getState().filesAutoReveal).toBe(false);
    act(() => { openFile(deps(), { abs: `${ROOT}/src/lib/deep.ts` }, { way: 'idx' }); });
    expect(screen.getByRole('treeitem', { name: 'src' })).toHaveAttribute('aria-expanded', 'false');
  });
  it('"Reveal in Files" is in the file menu of other surfaces, not in the tree\'s own', async () => {
    const entry = fileMenu(deps(), { abs: `${ROOT}/src/lib/deep.ts` }).find((e) => e.kind === 'item' && e.id === 'file-reveal-files');
    expect(entry).toMatchObject({ label: FILE_OPEN.copy.revealInFiles });
    expect(fileMenu(deps({ inFiles: true }), { abs: `${ROOT}/src/lib/deep.ts` }).some((e) => e.kind === 'item' && e.id === 'file-reveal-files')).toBe(false);
    expect(fileMenu(deps(), { abs: '/elsewhere/x.ts' }).some((e) => e.kind === 'item' && e.id === 'file-reveal-files')).toBe(false);
    renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await screen.findByRole('treeitem', { name: 'README.md' });
    act(() => { if (entry?.kind === 'item') entry.onSelect(); });
    expect(await screen.findByRole('treeitem', { name: 'deep.ts' })).toHaveAttribute('aria-selected', 'true');
  });
  it('an open folder row is sticky (one row lower per level, a few levels deep), a closed one is not; a guide runs under each open folder, stronger for the open file\'s', async () => {
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await user.click(await screen.findByRole('treeitem', { name: 'src' }));
    await user.click(await screen.findByRole('treeitem', { name: 'lib' }));
    expect(screen.getByRole('treeitem', { name: 'src' })).toHaveAttribute('data-files-sticky');
    expect(screen.getByRole('treeitem', { name: 'lib' }).style.getPropertyValue('--stick-depth')).toBe('1');
    expect(screen.getByRole('treeitem', { name: 'apps' })).not.toHaveAttribute('data-files-sticky');
    const groups = [...document.querySelectorAll('[data-tree-guide]')];
    expect(groups).toHaveLength(2);
    expect(groups.some((g) => g.hasAttribute('data-guide-active'))).toBe(false);
    await user.click(await screen.findByRole('treeitem', { name: 'deep.ts' }));
    await waitFor(() => expect(document.querySelectorAll('[data-guide-active]')).toHaveLength(1));
    expect(document.querySelector('[data-guide-active]')).toContainElement(screen.getByRole('treeitem', { name: 'deep.ts' }));
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toMatch(/\[data-files-sticky\]\s*\{[^}]*position:\s*sticky/);
    // owner 17 Dec: a global rule on the sidebar's own [data-indent-guide] collapsed the sidebar guide line to no height.
    expect(css).not.toMatch(/\[data-indent-guide\]/);
    expect(css).toMatch(/\[data-tree-guide\]::before\s*\{[^}]*var\(--idx-separator\)/);
  });
});

describe('IDX-1785: compact folders', () => {
  it('a chain of single-folder levels is one row, each name clickable; arrows and Expand all still work', async () => {
    const client = host();
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    const apps = await screen.findByRole('treeitem', { name: 'apps' });
    await user.click(apps);
    const row = await screen.findByRole('treeitem', { name: 'apps/host/src/files' });
    expect(row).toHaveAttribute('data-path', 'apps');
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(within(row).getAllByTestId('files-segment').map((s) => s.dataset.segment)).toEqual(['apps', 'apps/host', 'apps/host/src', 'apps/host/src/files']);
    expect(screen.getByRole('treeitem', { name: 'a.ts' })).toHaveAttribute('data-depth', '1');
    // a name inside the row cuts it there: the rest shows below as its own (joined) row
    await user.click(within(row).getByText('host'));
    const cut = await screen.findByRole('treeitem', { name: 'apps/host' });
    expect(cut).toHaveAttribute('data-path', 'apps');
    const below = await waitFor(() => { const r = document.querySelector<HTMLElement>('[data-path="apps/host/src"]'); expect(r).toHaveTextContent('src'); return r!; });
    await user.click(below);
    expect(await screen.findByRole('treeitem', { name: 'src/files' })).toHaveAttribute('data-path', 'apps/host/src');
    // the arrow keys act on the row: Left closes it, Right opens it again
    cut.focus();
    await user.keyboard('{ArrowLeft}');
    await waitFor(() => expect(screen.getByRole('treeitem', { name: 'apps' })).toHaveAttribute('aria-expanded', 'false'));
    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(screen.getByRole('treeitem', { name: /^apps/ })).toHaveAttribute('aria-expanded', 'true'));
  });
  it('the folds are remembered per real folder: a new window opens the chain again by itself', async () => {
    const first = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await first.user.click(await screen.findByRole('treeitem', { name: 'apps' }));
    await screen.findByRole('treeitem', { name: 'apps/host/src/files' });
    first.unmount();
    renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    expect(await screen.findByRole('treeitem', { name: 'apps/host/src/files' })).toHaveAttribute('aria-expanded', 'true');
  });
  it('the Files menu switch shows every level again (default On)', async () => {
    expect(usePrefs.getState().filesCompactFolders).toBe(true);
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await user.click(await screen.findByRole('treeitem', { name: 'apps' }));
    await screen.findByRole('treeitem', { name: 'apps/host/src/files' });
    await user.click(screen.getByTestId('files-options'));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: FILES_PANEL.copy.compactFolders }));
    expect(await screen.findByRole('treeitem', { name: 'host' })).toBeInTheDocument();
    expect(screen.queryByRole('treeitem', { name: 'apps/host/src/files' })).toBeNull();
  });
});

describe('IDX-1786: the filter', () => {
  const entries: FileNode[] = [d('src'), d('src/util'), f('src/util/greeting.ts'), f('src/greet.ts'), f('README.md')];
  const scanHost = (r: object = { entries, truncated: false }) => host({ 'files.scan': () => r as never });
  it('finds folders as well as files, marks the matched letters and shows the parent folder', async () => {
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: scanHost(), state });
    await user.type(await screen.findByTestId('files-filter'), 'util');
    const rows = await screen.findAllByTestId('files-filter-row');
    const dir = rows.find((r) => r.dataset.kind === 'dir')!;
    expect(dir).toHaveAttribute('aria-label', 'src/util');
    expect([...dir.querySelectorAll('mark[data-match]')].map((m) => m.textContent).join('')).toBe('util');
    expect(dir.querySelector('[data-match-dir]')).toHaveTextContent('src');
    // a file whose letters are spread: every matched letter is marked
    await user.clear(screen.getByTestId('files-filter'));
    await user.type(screen.getByTestId('files-filter'), 'gt');
    const file = (await screen.findAllByTestId('files-filter-row')).find((r) => r.getAttribute('aria-label') === 'src/greet.ts')!;
    expect([...file.querySelectorAll('mark[data-match]')].map((m) => m.textContent).join('')).toBe('gt');
  });
  it('a folder result opens the tree down to it; Enter opens the best match; Esc clears', async () => {
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: scanHost(), state });
    const box = await screen.findByTestId('files-filter');
    await user.type(box, 'util');
    await user.click((await screen.findAllByTestId('files-filter-row')).find((r) => r.dataset.kind === 'dir')!);
    expect(box).toHaveValue('');
    expect(await screen.findByRole('tree')).toBeInTheDocument();
    await user.type(box, 'README{Enter}');
    expect(await screen.findByTestId('files-breadcrumb')).toHaveTextContent(/README\.md/);
    await user.type(box, 'zz{Escape}');
    expect(box).toHaveValue('');
  });
  it('⌘F with the focus in the panel goes to the filter', async () => {
    renderWithIdx(<FilesView projectId="p1" />, { client: scanHost(), state });
    const row = await screen.findByRole('treeitem', { name: 'README.md' });
    row.focus();
    fireEvent.keyDown(row, { key: 'f', metaKey: true });
    expect(screen.getByTestId('files-filter')).toHaveFocus();
  });
  it('the last listing is reused for a short time and dropped when a file changes', async () => {
    const client = scanHost();
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    const box = await screen.findByTestId('files-filter');
    const scans = () => client.calls.filter((c) => c.method === 'files.scan').length;
    await user.type(box, 'a');
    await screen.findAllByTestId('files-filter-row');
    expect(scans()).toBe(1);
    await user.clear(box);
    await user.type(box, 'a');
    await screen.findAllByTestId('files-filter-row');
    expect(scans()).toBe(1);
    await user.clear(box);
    act(() => client.emit('files.changed', { root: ROOT, changes: [{ type: 'add', path: 'new.ts' }] }));
    await user.type(box, 'a');
    await waitFor(() => expect(scans()).toBe(2));
  });
  it('a listing the host stopped for time says so in words; one that never answers stops waiting and says so', async () => {
    const stopped = renderWithIdx(<FilesView projectId="p1" />, { client: scanHost({ entries, truncated: true, limit: 'time' }), state });
    await stopped.user.type(await screen.findByTestId('files-filter'), 'util');
    expect(await screen.findByTestId('files-filter-stopped')).toHaveTextContent(FILES_PANEL.copy.filterStopped(entries.length));
    stopped.unmount();
    const panel = FILES_PANEL as { filterTimeoutMs: number; slowLoadAfterMs: number };
    const was = { t: panel.filterTimeoutMs, s: panel.slowLoadAfterMs };
    panel.filterTimeoutMs = 400; panel.slowLoadAfterMs = 50;
    try {
      const never = host({ 'files.scan': () => new Promise(() => undefined) });
      const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: never, state });
      await user.type(await screen.findByTestId('files-filter'), 'util');
      expect(await screen.findByTestId('files-filter-searching')).toHaveTextContent(FILES_PANEL.copy.filterSearching);
      expect(await screen.findByTestId('files-filter-stopped')).toBeInTheDocument();
    } finally { panel.filterTimeoutMs = was.t; panel.slowLoadAfterMs = was.s; }
  });
});

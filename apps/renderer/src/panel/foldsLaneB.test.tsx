import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FOLDS } from '#config';
import type { FileNode } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { foldMemory, resetFoldMemoryForTests } from '../store/foldMemory';
import { DiffView, diffFoldScope } from './DiffView';
import { filesFoldScope } from './FileTree';
import { runFoldAllInRegion } from '../store/foldRegions';
import { SHORTCUTS, shortcutCollisions } from '#config';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre class="shiki">${c}</pre>` }));
const { FilesView } = await import('./FilesView');

beforeEach(() => { resetFoldMemoryForTests(); localStorage.clear(); });

const file = (name: string, dir: string) => ({ name, path: `${dir}/${name}`, kind: 'file' as const });
const level = (dir: string, kids: FileNode[]): FileNode => ({ name: dir.split('/').at(-1)!, path: dir, kind: 'dir' as const, children: kids });
const tree: FileNode[] = [
  level('src', [level('src/lib', [file('a.ts', 'src/lib')]), file('main.ts', 'src')]),
  level('docs', [file('x.md', 'docs')]),
  { name: 'README.md', path: 'README.md', kind: 'file' as const },
];
const state = { projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) } };
const rows = () => screen.getAllByRole('treeitem').map((r) => r.getAttribute('data-path'));

describe('ticket 250: Files tree', () => {
  it('folders are the fold primitive: one chevron first, the whole row, aria-expanded; one tab stop', async () => {
    const client = createFakeHost({ 'files.tree': () => tree });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    const src = await screen.findByRole('treeitem', { name: 'src' });
    expect(src).toHaveAttribute('aria-expanded', 'false');
    expect(src.firstElementChild).toHaveAttribute('data-fold-chevron');
    expect(screen.getAllByRole('treeitem').filter((r) => r.tabIndex === 0)).toHaveLength(1);
    await user.click(src);
    expect(src).toHaveAttribute('aria-expanded', 'true');
    expect(rows()).toEqual(['src', 'src/lib', 'src/main.ts', 'docs', 'README.md']);
  });
  it('arrow keys: Down/Up/Home/End move, Right opens then enters, Left closes then goes to the parent', async () => {
    const client = createFakeHost({ 'files.tree': () => tree });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    const src = await screen.findByRole('treeitem', { name: 'src' });
    act(() => src.focus());
    await user.keyboard('{ArrowRight}'); // opens
    expect(src).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{ArrowRight}'); // enters
    expect(document.activeElement).toHaveAttribute('data-path', 'src/lib');
    await user.keyboard('{ArrowRight}{ArrowRight}'); // opens lib, enters a.ts
    expect(document.activeElement).toHaveAttribute('data-path', 'src/lib/a.ts');
    await user.keyboard('{ArrowLeft}'); // a file: to the parent
    expect(document.activeElement).toHaveAttribute('data-path', 'src/lib');
    await user.keyboard('{ArrowLeft}'); // closes lib
    expect(screen.getByRole('treeitem', { name: 'lib' })).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{ArrowLeft}'); // to src
    expect(document.activeElement).toHaveAttribute('data-path', 'src');
    await user.keyboard('{End}');
    expect(document.activeElement).toHaveAttribute('data-path', 'README.md');
    await user.keyboard('{Home}{ArrowDown}');
    expect(document.activeElement).toHaveAttribute('data-path', 'src/lib');
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toHaveAttribute('data-path', 'src');
    // the one tab stop followed the focus
    expect(screen.getAllByRole('treeitem').filter((r) => r.tabIndex === 0).map((r) => r.getAttribute('data-path'))).toEqual(['src']);
  });
  it('open folders are remembered per project (a remount restores them; another project does not see them)', async () => {
    const client = createFakeHost({ 'files.tree': () => tree });
    const first = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await first.user.click(await screen.findByRole('treeitem', { name: 'docs' }));
    expect(foldMemory.get(filesFoldScope('p1'), 'docs')).toBe(true);
    expect(foldMemory.get(filesFoldScope('p2'), 'docs')).toBeUndefined();
    first.unmount();
    renderWithIdx(<FilesView projectId="p1" />, { client, state });
    expect(await screen.findByRole('treeitem', { name: 'docs' })).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(rows()).toContain('docs/x.md'));
  });
  it('Expand all opens the shown folders (one level per press, never walking the disk); Collapse all closes them all', async () => {
    const client = createFakeHost({ 'files.tree': () => tree });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await screen.findByRole('treeitem', { name: 'src' });
    await user.click(screen.getByRole('button', { name: FOLDS.copy.expandAllFolders }));
    await waitFor(() => expect(rows()).toEqual(['src', 'src/lib', 'src/main.ts', 'docs', 'docs/x.md', 'README.md']));
    // lib was revealed by that press and is still closed: the toggle still offers Expand
    await user.click(await screen.findByRole('button', { name: FOLDS.copy.expandAllFolders }));
    await waitFor(() => expect(rows()).toContain('src/lib/a.ts'));
    await user.click(await screen.findByRole('button', { name: FOLDS.copy.collapseAllFolders }));
    await waitFor(() => expect(rows()).toEqual(['src', 'docs', 'README.md']));
  });
  it('no toggle when the tree has no folder', async () => {
    const client = createFakeHost({ 'files.tree': () => [{ name: 'a.txt', path: 'a.txt', kind: 'file' }] });
    renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await screen.findByRole('treeitem', { name: 'a.txt' });
    expect(screen.queryByRole('button', { name: FOLDS.copy.expandAllFolders })).toBeNull();
  });
});

const patch = '@@ -1,1 +1,1 @@\n-old\n+new\n';
const diffState = (n: number) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
  messages: { s1: [makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'files_changed', files: Array.from({ length: n }, (_, i) => ({ path: `f${i}.js`, add: 1, del: 1 })), diff: true }] })] },
});
const headers = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-diff-header]')];
const headersReady = (n: number) => waitFor(() => expect(headers()).toHaveLength(n));
const diffs = (n: number) => () => Array.from({ length: n }, (_, i) => ({ path: `f${i}.js`, patch, add: 1, del: 1 }));

describe('ticket 250: Diff panel', () => {
  it('file headers are the fold primitive (open by default); a close is remembered per project', async () => {
    const client = createFakeHost({ 'session.diff': diffs(2) });
    const { user } = renderWithIdx(<DiffView projectId="p1" />, { client, state: diffState(2) });
    await headersReady(2);
    const head = headers()[0]!;
    expect(head).toHaveAttribute('aria-expanded', 'true');
    expect(head.firstElementChild).toHaveAttribute('data-fold-chevron');
    await user.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(foldMemory.get(diffFoldScope('p1'), 'f0.js')).toBe(false);
  });
  it('Expand all / Collapse all shows with 2+ files and acts on every file section', async () => {
    const client = createFakeHost({ 'session.diff': diffs(3) });
    const { user } = renderWithIdx(<DiffView projectId="p1" />, { client, state: diffState(3) });
    await headersReady(3);
    await user.click(screen.getByRole('button', { name: FOLDS.copy.collapseAllFiles }));
    await waitFor(() => expect(headers().filter((b) => b.getAttribute('aria-expanded') === 'false')).toHaveLength(3));
    expect(screen.queryAllByTestId('diff-row')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: FOLDS.copy.expandAllFiles }));
    await waitFor(() => expect(screen.getAllByTestId('diff-row')).toHaveLength(6));
  });
  it('one file: no toggle. Arrow keys move between headers; Right opens, Left closes', async () => {
    const one = renderWithIdx(<DiffView projectId="p1" />, { client: createFakeHost({ 'session.diff': diffs(1) }), state: diffState(1) });
    await headersReady(1);
    expect(screen.queryByRole('button', { name: FOLDS.copy.collapseAllFiles })).toBeNull();
    one.unmount();
    const { user } = renderWithIdx(<DiffView projectId="p1" />, { client: createFakeHost({ 'session.diff': diffs(3) }), state: diffState(3) });
    await headersReady(3);
    act(() => headers()[0]!.focus());
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toHaveTextContent('f1.js');
    await user.keyboard('{End}');
    expect(document.activeElement).toHaveTextContent('f2.js');
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Home}');
    expect(document.activeElement).toHaveTextContent('f0.js');
  });
});

describe('ticket 252: Expand all / Collapse all act on the focused list', () => {
  it('in the Files tree, ⌥⌘E opens its folders and ⇧⌥⌘E closes them; outside any list nothing here handles it (the chat does)', async () => {
    const client = createFakeHost({ 'files.tree': () => tree });
    renderWithIdx(<FilesView projectId="p1" />, { client, state });
    const src = await screen.findByRole('treeitem', { name: 'src' });
    act(() => src.focus());
    expect(runFoldAllInRegion(true)).toBe(true);
    await waitFor(() => expect(rows()).toContain('src/lib'));
    expect(runFoldAllInRegion(false)).toBe(true);
    await waitFor(() => expect(rows()).toEqual(['src', 'docs', 'README.md']));
    act(() => (document.activeElement as HTMLElement).blur());
    expect(runFoldAllInRegion(true, document.body)).toBe(false);
  });
  it('in the Diff list the same keys act on its files', async () => {
    renderWithIdx(<DiffView projectId="p1" />, { client: createFakeHost({ 'session.diff': diffs(2) }), state: diffState(2) });
    await headersReady(2);
    act(() => headers()[0]!.focus());
    expect(runFoldAllInRegion(false)).toBe(true);
    await waitFor(() => expect(headers().every((h) => h.getAttribute('aria-expanded') === 'false')).toBe(true));
    expect(runFoldAllInRegion(true)).toBe(true);
    await waitFor(() => expect(headers().every((h) => h.getAttribute('aria-expanded') === 'true')).toBe(true));
  });
  it('the two keys are still free of collisions', () => {
    for (const id of ['folds.expandAll', 'folds.collapseAll'] as const) {
      expect(SHORTCUTS.some((s) => s.id === id)).toBe(true);
      expect(shortcutCollisions(id)).toEqual([]);
    }
  });
});

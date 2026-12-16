import { FILES_GIT, FILES_PANEL } from '#config';
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import type { RpcMap } from '../host/rpc';
import { applyRootChanges } from './filesRefresh';
import { gitView } from './FileTree';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre class="shiki">${c}</pre>` }));
const { FilesView } = await import('./FilesView');

// Ticket 1782 (ignored files shown dimmed, switch in the Files menu) and ticket 1783 (git colours, letters and folder dots).
const tree = [
  { name: 'src', path: 'src', kind: 'dir' as const },
  { name: 'dist', path: 'dist', kind: 'dir' as const, ignored: true },
  { name: '.env', path: '.env', kind: 'file' as const, ignored: true },
  { name: 'edit.ts', path: 'edit.ts', kind: 'file' as const },
  { name: 'new.ts', path: 'new.ts', kind: 'file' as const },
  { name: 'clean.ts', path: 'clean.ts', kind: 'file' as const },
];
const state = { projects: { p1: makeProject({ id: 'p1', path: '/work/p' }) } };
const host = (git: RpcMap['files.gitStatus']['result']) => createFakeHost({ 'files.tree': () => tree, 'files.gitStatus': () => git });

beforeEach(() => { usePrefs.getState().update({ filesShowIgnored: true }); });

describe('ignored files (ticket 1782)', () => {
  it('shows ignored entries dimmed by default, with the hint in words', async () => {
    renderWithIdx(<FilesView projectId="p1" />, { client: host({ known: false, files: {} }), state });
    const env = await screen.findByRole('treeitem', { name: /\.env/ });
    expect(env).toHaveAttribute('data-ignored');
    expect(env).toHaveAttribute('aria-description', FILES_PANEL.copy.ignoredHint);
    expect(screen.getByRole('treeitem', { name: /dist/ })).toHaveAttribute('data-ignored');
    expect(screen.getByRole('treeitem', { name: /clean\.ts/ })).not.toHaveAttribute('data-ignored');
  });
  it('the Files menu switch hides them and the choice is remembered in prefs', async () => {
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: host({ known: false, files: {} }), state });
    await screen.findByRole('treeitem', { name: /\.env/ });
    await user.click(screen.getByTestId('files-options'));
    const item = await screen.findByRole('menuitemcheckbox', { name: FILES_PANEL.copy.showIgnored });
    expect(item).toHaveAttribute('aria-checked', 'true');
    await user.click(item);
    await waitFor(() => expect(screen.queryByRole('treeitem', { name: /\.env/ })).toBeNull());
    expect(screen.queryByRole('treeitem', { name: /dist/ })).toBeNull();
    expect(screen.getByRole('treeitem', { name: /clean\.ts/ })).toBeInTheDocument();
    expect(usePrefs.getState().filesShowIgnored).toBe(false);
  });
  it('a file added live keeps the host\'s ignored flag', () => {
    const next = applyRootChanges([], [{ type: 'add', path: '.env.local', ignored: true }]);
    expect(next?.[0]).toMatchObject({ path: '.env.local', ignored: true });
  });
});

describe('git state in the tree (ticket 1783)', () => {
  it('a changed file shows its colour class and letter, a folder holding a change a dot, and hover says it in words', async () => {
    const git: RpcMap['files.gitStatus']['result'] = { known: true, files: { 'edit.ts': 'modified', 'new.ts': 'untracked', 'src/deep/x.ts': 'conflict' } };
    renderWithIdx(<FilesView projectId="p1" />, { client: host(git), state });
    const edit = await screen.findByRole('treeitem', { name: /edit\.ts/ });
    await waitFor(() => expect(edit).toHaveAttribute('data-git', 'modified'));
    expect(edit).toHaveClass('text-git-modified');
    expect(edit.querySelector('[data-git-mark="file"]')).toHaveTextContent(FILES_GIT.states.modified.letter);
    expect(edit.querySelector('[data-git-mark="file"]')).toHaveAttribute('aria-description', FILES_GIT.states.modified.label);
    const fresh = screen.getByRole('treeitem', { name: /new\.ts/ });
    expect(fresh).toHaveClass('text-git-untracked');
    expect(fresh.querySelector('[data-git-mark="file"]')).toHaveTextContent('U');
    const src = screen.getByRole('treeitem', { name: /^src/ });
    const dot = src.querySelector('[data-git-mark="dir"]');
    expect(dot).toHaveAttribute('data-git-dir', 'conflict');
    expect(dot).toHaveAttribute('aria-label', FILES_GIT.folderLabel);
    expect(screen.getByRole('treeitem', { name: /clean\.ts/ }).querySelector('[data-git-mark]')).toBeNull();
  });
  it('shows no mark at all when the project is not a repository or git did not answer', async () => {
    renderWithIdx(<FilesView projectId="p1" />, { client: host({ known: false, files: {} }), state });
    await screen.findByRole('treeitem', { name: /edit\.ts/ });
    await waitFor(() => expect(document.querySelector('[data-git-mark]')).toBeNull());
    expect(document.querySelector('[data-git]')).toBeNull();
  });
  it('a folder takes the worst state inside it', () => {
    const v = gitView({ 'a/b/x.ts': 'untracked', 'a/y.ts': 'deleted', 'c/z.ts': 'added' });
    expect(v.dirs).toEqual({ a: 'deleted', 'a/b': 'untracked', c: 'added' });
  });
});

import { FILES_PANEL } from '#config';
import { act, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { getPreloadMock } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { resetFoldMemoryForTests } from '../store/foldMemory';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import type { FileNode } from '../host/rpc';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { FilesView } = await import('./FilesView');

// Tickets 1788 (a web page opens in the Browser tab) and 1789 (file nesting, sort choice).
const ROOT = '/work/idx';
const state = { projects: { p1: makeProject({ id: 'p1', path: ROOT }) } };
const f = (name: string, mtimeMs = 0): FileNode => ({ name, path: name, kind: 'file', mtimeMs });
const d = (name: string): FileNode => ({ name, path: name, kind: 'dir' });
// In the order the host lists them: folders first, then A to Z.
const LIST: FileNode[] = [d('src'), f('index.html', 5), f('notes.md', 2), f('package.json', 1), f('pnpm-lock.yaml', 9), f('x.test.ts', 4), f('x.ts', 3)];
const host = () => createFakeHost({ 'files.tree': ({ dir }) => (dir ? [] : LIST) });
const tops = () => [...document.querySelectorAll<HTMLElement>('[role="tree"] > li > [role="treeitem"]')].map((e) => e.dataset.path);

beforeEach(() => { resetFoldMemoryForTests(); act(() => { usePrefs.getState().update({ ...DEFAULT_PREFS }); }); });

describe('IDX-1789: nested files and sort', () => {
  it('nesting is on by default: the lock file sits under package.json and x.test.ts under x.ts; a click on the chevron opens them', async () => {
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await screen.findByRole('treeitem', { name: 'package.json' });
    expect(tops()).toEqual(['src', 'index.html', 'notes.md', 'package.json', 'x.ts']);
    expect(screen.queryByRole('treeitem', { name: 'pnpm-lock.yaml' })).toBeNull();
    const parent = screen.getByRole('treeitem', { name: 'package.json' });
    expect(parent).toHaveAttribute('aria-expanded', 'false');
    await user.click(parent.querySelector('[data-nest-toggle]')!);
    const group = document.querySelector('[data-nested-group]') as HTMLElement;
    expect(within(group).getByRole('treeitem', { name: 'pnpm-lock.yaml' })).toBeInTheDocument();
    expect(parent).toHaveAttribute('aria-expanded', 'true');
  });
  it('the arrow keys fold a nesting parent without opening the file', async () => {
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    const parent = await screen.findByRole('treeitem', { name: 'x.ts' });
    parent.focus();
    await user.keyboard('{ArrowRight}');
    expect(await screen.findByRole('treeitem', { name: 'x.test.ts' })).toBeInTheDocument();
    expect(screen.queryByTestId('file-view')).toBeNull();
    await user.keyboard('{ArrowLeft}');
    expect(screen.queryByRole('treeitem', { name: 'x.test.ts' })).toBeNull();
  });
  it('the Files menu switch turns nesting off: a flat list, every file on its own row', async () => {
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await screen.findByRole('treeitem', { name: 'package.json' });
    await user.click(screen.getByTestId('files-options'));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: FILES_PANEL.copy.nesting }));
    expect(usePrefs.getState().filesNesting).toBe(false);
    expect(tops()).toEqual(['src', 'index.html', 'notes.md', 'package.json', 'pnpm-lock.yaml', 'x.test.ts', 'x.ts']);
  });
  it('Sort by Modified puts the newest first (folders still first) and is remembered for this project only', async () => {
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await screen.findByRole('treeitem', { name: 'package.json' });
    await user.click(screen.getByTestId('files-options'));
    await user.click(await screen.findByRole('menuitemradio', { name: FILES_PANEL.copy.sort.modified }).catch(() => screen.findByRole('menuitemcheckbox', { name: FILES_PANEL.copy.sort.modified })));
    expect(usePrefs.getState().filesSort).toEqual({ p1: 'modified' });
    expect(tops()).toEqual(['src', 'index.html', 'x.ts', 'notes.md', 'package.json']);
    await user.click(screen.getByTestId('files-options'));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: FILES_PANEL.copy.sort.name }));
    expect(usePrefs.getState().filesSort).toEqual({});
    expect(tops()).toEqual(['src', 'index.html', 'notes.md', 'package.json', 'x.ts']);
  });
  it('a web page in the tree opens in the Browser tab with its file address, not in the framed preview', async () => {
    const { user, store } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await user.click(await screen.findByRole('treeitem', { name: 'index.html' }));
    expect(getPreloadMock().browser.newTab).toHaveBeenCalledWith('p1', 'file:///work/idx/index.html');
    expect(store.getState().rightPanel.open).toBe(true);
    expect(screen.queryByTestId('html-frame')).toBeNull();
    expect(screen.queryByTestId('file-view')).toBeNull();
  });
});

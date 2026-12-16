import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FILES_PANEL } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { useInstalledEditors } from '../lib/editor';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { FilesView } = await import('./FilesView');

const top = [
  { name: 'src', path: 'src', kind: 'dir' as const },
  { name: 'README.md', path: 'README.md', kind: 'file' as const },
];
const deep = [
  ...top,
  { name: 'greet.js', path: 'src/greet.js', kind: 'file' as const },
  { name: 'util', path: 'src/util', kind: 'dir' as const },
  { name: 'greeting.test.ts', path: 'src/util/greeting.test.ts', kind: 'file' as const },
  { name: 'sock', path: 'src/sock', kind: 'other' as const },
];
const state = { projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) } };
const host = (truncated = false) => createFakeHost({
  'files.tree': () => top,
  'files.scan': () => ({ entries: deep, truncated }),
  'files.read': () => ({ kind: 'text', text: 'x' }),
});

describe('Files panel: filter box (audit Next)', () => {
  it('typing searches the whole project (one deep listing), files and folders, best match first; Esc clears', async () => {
    const client = host();
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await screen.findByRole('treeitem', { name: 'README.md' });
    const box = screen.getByRole('searchbox', { name: 'Filter files' });
    await user.type(box, 'greet');
    const results = await screen.findByRole('list', { name: 'Matching files' });
    expect(within(results).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['src/greet.js', 'src/util/greeting.test.ts']);
    expect(client.calls.filter((c) => c.method === 'files.scan').at(-1)?.params).toEqual({ root: '/work/idx', depth: FILES_PANEL.filterDepth });
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.queryByRole('tree')).toBeNull();
    await user.click(within(results).getByRole('button', { name: 'src/greet.js' }));
    // ticket 1247 r2: the file's place reads as a breadcrumb (Files › src › greet.js).
    expect(await screen.findByTestId('files-breadcrumb')).toHaveTextContent(/Files.*src.*greet\.js/);
    await user.type(box, '{Escape}');
    expect(box).toHaveValue('');
    expect(screen.getByRole('tree')).toBeInTheDocument();
  });

  it('a capped listing says so above the results instead of a silent "No files match"', async () => {
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: host(true), state });
    await user.type(await screen.findByRole('searchbox', { name: 'Filter files' }), 'zzz');
    expect(await screen.findByRole('note')).toHaveTextContent(FILES_PANEL.filterCappedNotice);
    expect(screen.getByText('No files match “zzz”.')).toBeInTheDocument();
  });
  it('folders at the depth limit also count as capped', async () => {
    const deepDir = { name: 'x', path: Array.from({ length: FILES_PANEL.filterDepth }, (_, i) => `d${i}`).join('/'), kind: 'dir' as const };
    const client = createFakeHost({ 'files.tree': () => top, 'files.scan': () => ({ entries: [...deep, deepDir], truncated: false }) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.type(await screen.findByRole('searchbox', { name: 'Filter files' }), 'greet');
    expect(await screen.findByRole('note')).toBeInTheDocument();
  });
  it('no match says so', async () => {
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await user.type(await screen.findByRole('searchbox', { name: 'Filter files' }), 'zzz');
    expect(await screen.findByText('No files match “zzz”.')).toBeInTheDocument();
  });
});

describe('Files panel: row context menu (audit Next)', () => {
  it('right-click a file: the same file menu as everywhere (Open in the app, in the editor, Reveal, Copy path) plus Mention in chat', async () => {
    const { user, store } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    const row = await screen.findByRole('treeitem', { name: 'README.md' });
    fireEvent.contextMenu(row);
    const menu = await screen.findByRole('menu', { name: 'File' });
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Open in IDXClick', 'Open with default app⌘-click', 'Reveal in Finder', 'Copy path', 'Mention in chat']);
    await user.click(within(menu).getByRole('menuitem', { name: 'Mention in chat' }));
    expect(store.getState().composerInsert).toMatchObject({ text: '@README.md' });
    fireEvent.contextMenu(row);
    await user.click(await screen.findByRole('menuitem', { name: 'Copy path' }));
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('/work/idx/README.md'));
    fireEvent.contextMenu(row);
    await user.click(await screen.findByRole('menuitem', { name: 'Reveal in Finder' }));
    expect(pm().revealInFinder).toHaveBeenCalledWith('/work/idx/README.md');
    fireEvent.contextMenu(row);
    await user.click(await screen.findByRole('menuitem', { name: /^Open with default app/ }));
    expect(pm().openInEditor).toHaveBeenCalledWith('/work/idx/README.md', 'default');
  });

  it('a click shows the file in this panel; ⌘-click opens the editor instead and shows nothing', async () => {
    const { user, store } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    const row = await screen.findByRole('treeitem', { name: 'README.md' });
    await user.keyboard('{Meta>}');
    await user.click(row);
    await user.keyboard('{/Meta}');
    expect(pm().openInEditor).toHaveBeenCalledWith('/work/idx/README.md', expect.anything());
    expect(store.getState().fileTarget).toBeNull();
  });

  it('works on filter results too, and the keyboard menu key opens it', async () => {
    const { user, store } = renderWithIdx(<FilesView projectId="p1" />, { client: host(), state });
    await user.type(await screen.findByRole('searchbox', { name: 'Filter files' }), 'greet.js');
    const hit = await screen.findByRole('button', { name: 'src/greet.js' });
    fireEvent.keyDown(hit, { key: 'F10', shiftKey: true });
    await user.click(await screen.findByRole('menuitem', { name: 'Mention in chat' }));
    await waitFor(() => expect(store.getState().composerInsert).toMatchObject({ text: '@src/greet.js' }));
  });
});

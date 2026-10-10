import { getPreloadMock as pm } from '../test/preloadMock';
import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre class="shiki">${c}</pre>` }));
const { FilesView, previewKind } = await import('./FilesView');

const tree = [
  { name: 'src', path: 'src', kind: 'dir' as const, children: [{ name: 'greet.js', path: 'src/greet.js', kind: 'file' as const }] },
  { name: 'README.md', path: 'README.md', kind: 'file' as const },
  { name: 'shot.png', path: 'shot.png', kind: 'file' as const },
  { name: '.env.example', path: '.env.example', kind: 'file' as const },
];
const state = { projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) } };

describe('FilesView', () => {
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
    expect(await screen.findByText('This project has no files yet')).toBeInTheDocument();
  });
  it('opens code, markdown and images; reveals in Finder; refreshes on files.changed', async () => {
    const client = createFakeHost({
      'files.tree': () => tree,
      'files.read': ({ path }) => ({ kind: 'text', text: path === 'README.md' ? '# IDX' : 'export const hi = 1' }),
    });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: 'src' }));
    await user.click(screen.getByRole('treeitem', { name: 'greet.js' }));
    expect(await screen.findByTestId('code-block')).toHaveTextContent('export const hi = 1');
    await user.click(screen.getByRole('treeitem', { name: 'README.md' }));
    expect(await screen.findByRole('heading', { name: 'IDX' })).toBeInTheDocument();
    await user.click(screen.getByRole('treeitem', { name: 'shot.png' }));
    expect(screen.getByRole('img', { name: 'shot.png' })).toHaveAttribute('src', 'idx-file://local/work/idx/shot.png');
    await user.click(screen.getByRole('button', { name: 'Reveal in Finder' }));
    expect(pm().revealInFinder).toHaveBeenCalledWith('/work/idx/shot.png');
    await user.click(screen.getByRole('button', { name: 'Open in Cursor' }));
    expect(pm().openInEditor).toHaveBeenCalledWith('/work/idx/shot.png', 'cursor');
    const before = client.calls.filter((c) => c.method === 'files.tree').length;
    act(() => client.emit('files.changed', { projectId: 'p1', paths: ['new.txt'] }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'files.tree').length).toBe(before + 1));
    expect(client.calls.some((c) => c.method === 'files.watch')).toBe(true);
  });
  it('loads directory children one level at a time when the host sends a flat listing', async () => {
    const client = createFakeHost({
      'files.tree': ({ dir }) => (dir === 'src'
        ? [{ name: 'greet.js', path: 'src/greet.js', kind: 'file' as const }]
        : [{ name: 'src', path: 'src', kind: 'dir' as const }]),
    });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: 'src' }));
    expect(await screen.findByRole('treeitem', { name: 'greet.js' })).toBeInTheDocument();
    expect(client.calls).toContainEqual({ method: 'files.tree', params: { projectId: 'p1', dir: 'src' } });
  });
});

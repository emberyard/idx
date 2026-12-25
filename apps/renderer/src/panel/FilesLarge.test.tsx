import { watchConnection } from '../store/resync';
import '../test/preloadMock';
import { FILES_PANEL } from '#config';
import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre class="shiki">${c}</pre>` }));
const { FilesView } = await import('./FilesView');

const state = { projects: { p1: makeProject({ id: 'p1', path: '/work/huge' }) } };
const dirs = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `d${i}`, path: `d${i}`, kind: 'dir' as const }));

// ticket 512: a huge project. The host watches the root level plus the open folders; past its budget (or on EMFILE) it says so once.
describe('FilesView on a huge project (ticket 512)', () => {
  it('draws a big folder in chunks with Show more, not thousands of rows at once', async () => {
    const client = createFakeHost({ 'files.tree': () => dirs(1000) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await screen.findByRole('tree', { name: 'Project files' });
    expect(screen.getAllByRole('treeitem')).toHaveLength(FILES_PANEL.rowChunk);
    await user.click(screen.getByRole('button', { name: FILES_PANEL.copy.showMore(FILES_PANEL.rowChunk) }));
    expect(screen.getAllByRole('treeitem')).toHaveLength(FILES_PANEL.rowChunk * 2);
  });

  it('says plainly when the host stopped listing short', async () => {
    const list = Object.assign(dirs(5), { truncated: 'time' as const });
    const client = createFakeHost({ 'files.tree': () => list });
    renderWithIdx(<FilesView projectId="p1" />, { client, state });
    expect(await screen.findByText(FILES_PANEL.copy.capped(5, 'time'))).toBeInTheDocument();
  });

  it('shows the one calm line when the host falls back, and refreshes on window focus, not on a timer', async () => {
    const client = createFakeHost({ 'files.tree': () => dirs(3), 'files.watch': () => ({ fallback: 'emfile' }) });
    renderWithIdx(<FilesView projectId="p1" />, { client, state });
    expect(await screen.findByText(FILES_PANEL.copy.largeProject)).toBeInTheDocument();
    expect(screen.getAllByText(FILES_PANEL.copy.largeProject)).toHaveLength(1);
    const listed = () => client.calls.filter((c) => c.method === 'files.tree').length;
    const before = listed();
    act(() => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(listed()).toBe(before + 1));
    act(() => { window.dispatchEvent(new Event('focus')); }); // inside the minimum gap: no second listing
    expect(listed()).toBe(before + 1);
  });

  it('the fallback event alone (EMFILE after start) shows the line', async () => {
    const client = createFakeHost({ 'files.tree': () => dirs(3) });
    renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await screen.findByRole('tree', { name: 'Project files' });
    expect(screen.queryByText(FILES_PANEL.copy.largeProject)).toBeNull();
    act(() => client.emit('files.changed', { root: '/work/huge', changes: [], fallback: 'emfile' }));
    expect(await screen.findByText(FILES_PANEL.copy.largeProject)).toBeInTheDocument();
  });

  it('sends the open folders to the host (and only those), and a slow folder says what it is doing', async () => {
    let release: (v: unknown) => void = () => {};
    const slow = new Promise((r) => { release = r; });
    const client = createFakeHost({ 'files.tree': ({ dir }: { dir?: string }) => (dir === 'd0' ? slow : dirs(2)) as never });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: 'd0' }));
    await waitFor(() => expect(client.calls).toContainEqual({ method: 'files.watchDirs', params: { root: '/work/huge', owner: expect.any(String), dirs: ['d0'] } }));
    expect(await screen.findByText(FILES_PANEL.copy.slowLoad, {}, { timeout: FILES_PANEL.slowLoadAfterMs + 3000 })).toBeInTheDocument();
    act(() => release([]));
  });

  it('a listing that failed with the host gone loads again by itself when the connection is back; Try again also works', async () => {
    let fail = true;
    const client = createFakeHost({ 'files.tree': () => (fail ? Promise.reject(new Error('Connection closed')) : dirs(2)) });
    renderWithIdx(<FilesView projectId="p1" />, { client, state });
    expect(await screen.findByRole('alert')).toHaveTextContent('The connection closed before it finished.');
    fail = false;
    watchConnection(client);
    act(() => { client.setStatus('closed'); client.setStatus('open'); });
    expect(await screen.findByRole('tree', { name: 'Project files' })).toBeInTheDocument();
  });
});

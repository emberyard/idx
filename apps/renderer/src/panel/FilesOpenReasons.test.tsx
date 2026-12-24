import { getPreloadMock as pm } from '../test/preloadMock';
import { FILE_ERRORS, FILES } from '#config';
import { screen, waitFor } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../test/resizeObserver';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre class="shiki">${c}</pre>` }));
const { FilesView } = await import('./FilesView');
beforeAll(() => { installResizeObserver(); });
void pm;

const state = { projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) } };
const hostError = (fileError: string) => Object.assign(new Error('Invalid params'), { data: { fileError } });
const tree = [
  { name: 'a.txt', path: 'a.txt', kind: 'file' as const },
  { name: 'inlink.txt', path: 'inlink.txt', kind: 'file' as const, link: { target: 'a.txt', outside: false, broken: false } },
  { name: 'outlink.txt', path: 'outlink.txt', kind: 'file' as const, link: { target: '/elsewhere/n.txt', outside: true, broken: false } },
  { name: 'dead', path: 'dead', kind: 'file' as const, link: { target: 'nowhere', outside: false, broken: true } },
];

describe('why a file did not open (ticket 1780)', () => {
  it.each(['no-permission', 'timeout', 'outside-project', 'not-a-file'] as const)('%s gets its own sentence and Retry', async (reason) => {
    let fail = true;
    const client = createFakeHost({ 'files.tree': () => tree, 'files.read': () => (fail ? Promise.reject(hostError(reason)) : { kind: 'text', text: 'ok' }) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: /^a\.txt/ }));
    const card = await screen.findByTestId('file-failed');
    expect(card).toHaveAttribute('data-reason', reason);
    expect(screen.getByText(FILE_ERRORS.copy[reason])).toBeInTheDocument();
    expect(screen.queryByText(/moved or deleted after/)).toBeNull();
    // Reveal (nearest folder) is only for a file that is gone.
    expect(screen.queryByTestId('file-reveal-nearest')).toBeNull();
    fail = false;
    await user.click(screen.getByTestId('file-retry'));
    await waitFor(() => expect(screen.queryByTestId('file-failed')).toBeNull());
  });
  it('not-found gets its own sentence and Reveal, no Retry: the viewer watches the disk (ticket 1899)', async () => {
    const client = createFakeHost({ 'files.tree': () => tree, 'files.read': () => Promise.reject(hostError('not-found')) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: /^a\.txt/ }));
    expect(await screen.findByTestId('file-gone')).toBeInTheDocument();
    expect(screen.getByText(FILE_ERRORS.copy['not-found'])).toBeInTheDocument();
    expect(screen.getByTestId('file-reveal-nearest')).toBeInTheDocument();
    expect(screen.queryByTestId('file-retry')).toBeNull();
  });
  it('a failed call that is not a file reason says it could not be opened, with Retry', async () => {
    let fail = true;
    const client = createFakeHost({ 'files.tree': () => tree, 'files.read': () => (fail ? Promise.reject(new Error('socket closed')) : { kind: 'text', text: 'ok' }) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: /^a\.txt/ }));
    expect(await screen.findByText(FILE_ERRORS.copy.unknown)).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(FILE_ERRORS.copy.unknown)).toBeNull());
  });
});

describe('a big file opens in part (ticket 1781)', () => {
  it('shows the first part with Load more, which asks the host for more', async () => {
    const calls: (number | undefined)[] = [];
    const total = 5 * 1024 * 1024;
    const client = createFakeHost({
      'files.tree': () => tree,
      'files.read': (p: { maxBytes?: number }) => {
        calls.push(p.maxBytes);
        const shown = p.maxBytes ?? FILES.partialBytes;
        return { kind: 'text', text: 'line\n'.repeat(5), partial: { shown, total } };
      },
    });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: /^a\.txt/ }));
    const line = await screen.findByTestId('file-partial');
    expect(line.textContent).toContain('Showing the first 512 KB of 5 MB');
    await user.click(screen.getByTestId('file-load-more'));
    // the first part may be read twice (on open, then once the file's time stamp is known); Load more asks once, for more
    await waitFor(() => expect(calls.filter((c) => c !== undefined)).toEqual([FILES.partialBytes + FILES.loadMoreBytes]));
  });
  it('a whole file shows no part line', async () => {
    const client = createFakeHost({ 'files.tree': () => tree, 'files.read': () => ({ kind: 'text', text: 'x' }) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: /^a\.txt/ }));
    await screen.findByTestId('file-view');
    expect(screen.queryByTestId('file-partial')).toBeNull();
  });
});

describe('symbolic links in the tree (ticket 1779)', () => {
  it('mark a link and say where it leads; a broken one is dimmed with its reason', async () => {
    const client = createFakeHost({ 'files.tree': () => tree });
    renderWithIdx(<FilesView projectId="p1" />, { client, state });
    const inside = await screen.findByRole('treeitem', { name: /inlink\.txt/ });
    expect(inside).toHaveAttribute('data-link', 'inside');
    expect(inside).toHaveAttribute('aria-description', FILE_ERRORS.linkTo('a.txt'));
    expect(screen.getByRole('treeitem', { name: /outlink\.txt/ })).toHaveAttribute('aria-description', FILE_ERRORS.linkOutside('/elsewhere/n.txt'));
    const dead = screen.getByRole('treeitem', { name: /dead/ });
    expect(dead).toHaveAttribute('data-link', 'broken');
    expect(dead).toHaveAttribute('aria-description', 'Link target missing');
    expect(dead.className).toContain('text-muted-foreground');
    expect(screen.getByRole('treeitem', { name: /^a\.txt$/ }).querySelector('[data-link-mark]')).toBeNull();
  });
});

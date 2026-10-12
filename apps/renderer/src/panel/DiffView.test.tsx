import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useToasts } from '../ui/Toast';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeProject } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DiffView } from './DiffView';

const patch = '@@ -1,1 +1,1 @@\n-old\n+new\n';
const base = (withChanges: boolean, diff = true) => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
  messages: { s1: withChanges ? [makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'files_changed', files: [{ path: 'greet.js', add: 1, del: 1 }], ...(diff ? { diff: true } : {}) }] })] : [] },
});

describe('DiffView', () => {
  it('empty when the session has no changes', () => {
    renderWithIdx(<DiffView projectId="p1" />, { state: base(false) });
    expect(screen.getByRole('status')).toHaveTextContent('No changes in this session yet');
  });
  it('error with retry', async () => {
    const client = createFakeHost({ 'session.diff': () => Promise.reject(new Error('not a git repo')) });
    renderWithIdx(<DiffView projectId="p1" />, { client, state: base(true) });
    expect(await screen.findByRole('alert')).toHaveTextContent('not a git repo');
  });
  it('unified then split for the latest turn', async () => {
    const client = createFakeHost({ 'session.diff': () => [{ path: 'greet.js', patch, add: 1, del: 1 }] });
    const { user } = renderWithIdx(<DiffView projectId="p1" />, { client, state: base(true) });
    expect(screen.getByRole('status', { name: 'Loading diff' })).toBeInTheDocument();
    expect(await screen.findByText('greet.js')).toBeInTheDocument();
    expect(client.calls[0]).toEqual({ method: 'session.diff', params: { sessionId: 's1', messageId: 'a1' } });
    expect(screen.getAllByTestId('diff-row').map((r) => r.dataset.kind)).toEqual(['del', 'add']);
    await user.click(screen.getByRole('tab', { name: 'Split' }));
    expect(screen.getAllByTestId('split-row')).toHaveLength(1);
  });
  it('ends a diff with a quiet totals line, so a short diff reads as finished (IDX-54)', async () => {
    const client = createFakeHost({ 'session.diff': () => [{ path: 'greet.js', patch, add: 1, del: 1 }, { path: 'b.js', patch, add: 3, del: 0 }] });
    renderWithIdx(<DiffView projectId="p1" />, { client, state: base(true) });
    expect(await screen.findByTestId('diff-end')).toHaveTextContent('End of changes · 2 files · +4 −1');
  });
  it('turns without host snapshots are not offered (no request, empty state)', () => {
    const client = createFakeHost();
    renderWithIdx(<DiffView projectId="p1" />, { client, state: base(true, false) });
    expect(screen.getByRole('status')).toHaveTextContent('No changes in this session yet');
    expect(client.calls.some((c) => c.method === 'session.diff')).toBe(false);
  });
  it('scrolls to and marks the file a changed-files row asked for', async () => {
    const seen: string[] = [];
    const orig = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { seen.push(this.getAttribute('data-diff-path') ?? ''); };
    const client = createFakeHost({ 'session.diff': () => [
      { path: 'greet.js', patch, add: 1, del: 1 }, { path: 'docs/README.md', patch, add: 1, del: 1 },
    ] });
    renderWithIdx(<DiffView projectId="p1" />, { client, state: { ...base(true), diffTarget: { sessionId: 's1', messageId: 'a1', path: 'docs/README.md' } } });
    // The header shows the path as folder + file name spans (TruncatePath), so match the whole path element.
    await screen.findByText((_, el) => el?.hasAttribute('data-path') === true && el.textContent === 'docs/README.md');
    // The scroll runs in an effect after the paint that the text match resolves on, so wait for it.
    await waitFor(() => expect(seen).toEqual(['docs/README.md']));
    expect(document.querySelector('[data-diff-path="docs/README.md"]')).toHaveAttribute('data-target', 'true');
    Element.prototype.scrollIntoView = orig;
  });
  it('each file header has an Open in editor action (absolute path)', async () => {
    const client = createFakeHost({ 'session.diff': () => [{ path: 'src/greet.js', patch, add: 1, del: 1 }] });
    const { user } = renderWithIdx(<DiffView projectId="p1" />, { client, state: { ...base(true), projects: { p1: makeProject({ id: 'p1', path: '/work/site' }) } } });
    await user.click(await screen.findByRole('button', { name: 'Open src/greet.js in Cursor' }));
    expect(pm().openInEditor).toHaveBeenCalledWith('/work/site/src/greet.js', 'cursor');
    expect(screen.getByRole('button', { name: /src\/greet\.js/, expanded: true })).toBeInTheDocument();
  });
  it('says binary / too large instead of a patch', async () => {
    const client = createFakeHost({ 'session.diff': () => [
      { path: 'logo.png', patch: '', add: 0, del: 0, kind: 'binary' },
      { path: 'dump.sql', patch: '', add: 0, del: 0, kind: 'too_large' },
    ] });
    renderWithIdx(<DiffView projectId="p1" />, { client, state: base(true) });
    expect(await screen.findByText('Binary file')).toBeInTheDocument();
    expect(screen.getByText('Too large to diff')).toBeInTheDocument();
  });
  it('reverts a whole file after a confirm, then shows it as reverted (audit Later)', async () => {
    const client = createFakeHost({ 'session.diff': () => [{ path: 'greet.js', patch, add: 1, del: 1 }], 'session.revert': (p) => ({ path: p.path, reverted: 'file' as const }) });
    const { user } = renderWithIdx(<DiffView projectId="p1" />, { client, state: base(true) });
    await user.click(await screen.findByRole('button', { name: 'Revert greet.js' }));
    const dialog = screen.getByRole('dialog', { name: 'Revert this file?' });
    expect(dialog).toHaveTextContent('greet.js goes back to how it was before this turn.');
    expect(dialog).toHaveTextContent('If the file changed since this turn, nothing is touched.');
    expect(client.calls.some((c) => c.method === 'session.revert')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Revert' }));
    expect(client.calls.find((c) => c.method === 'session.revert')?.params).toEqual({ sessionId: 's1', messageId: 'a1', path: 'greet.js' });
    expect(await screen.findByRole('button', { name: 'greet.js reverted' })).toBeDisabled();
    expect(useToasts.getState().items.map((t) => t.title)).toContain('Reverted greet.js');
  });
  it('reverts one hunk by its index; a conflict is reported and nothing is marked', async () => {
    const two = '@@ -1,1 +1,1 @@\n-old\n+new\n@@ -9,1 +9,1 @@\n-a\n+b\n';
    const client = createFakeHost({
      'session.diff': () => [{ path: 'greet.js', patch: two, add: 2, del: 2 }],
      'session.revert': (p) => (p.hunk === 1 ? { path: p.path, reverted: 'hunk' as const } : Promise.reject(new Error('greet.js changed after this turn; revert it by hand'))),
    });
    const { user } = renderWithIdx(<DiffView projectId="p1" />, { client, state: base(true) });
    await user.click(await screen.findByRole('button', { name: 'Revert change 2 in greet.js' }));
    expect(screen.getByRole('dialog', { name: 'Revert this change?' })).toHaveTextContent('If the file changed since this turn (other than changes reverted here), nothing is touched.');
    await user.click(screen.getByRole('button', { name: 'Revert' }));
    expect(client.calls.find((c) => c.method === 'session.revert')?.params).toEqual({ sessionId: 's1', messageId: 'a1', path: 'greet.js', hunk: 1 });
    expect(await screen.findByRole('button', { name: 'Change 2 in greet.js reverted' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Revert change 1 in greet.js' }));
    await user.click(screen.getByRole('button', { name: 'Revert' }));
    await waitFor(() => expect(useToasts.getState().items.map((t) => t.description)).toContain('greet.js changed after this turn; revert it by hand'));
    expect(screen.getByRole('button', { name: 'Revert change 1 in greet.js' })).toBeEnabled();
  });
  it('offers no revert for binary or too-large files', async () => {
    const client = createFakeHost({ 'session.diff': () => [{ path: 'logo.png', patch: '', add: 0, del: 0, kind: 'binary' }] });
    renderWithIdx(<DiffView projectId="p1" />, { client, state: base(true) });
    expect(await screen.findByText('Binary file')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Revert/ })).toBeNull();
  });
});

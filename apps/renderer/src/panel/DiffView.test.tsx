import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
});

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Sidebar } from '../sidebar/Sidebar';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ArchivePage } from './ArchivePage';

function host() {
  const live = makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' });
  const repo = makeProject({ id: 'p2', name: 'old-site', kind: 'repo', path: '/code/old-site', archived: true, archivedAt: 3000, archivedReason: 'you' });
  const box = makeProject({ id: 'p3', name: 'Experiment', kind: 'sandbox', quick: false, path: '/sb/exp', archived: true, archivedAt: 5000, archivedReason: 'idle' });
  const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Fix the login bug', archived: true, archivedAt: 4000, archivedReason: 'you' });
  let sessions = [s1, makeSession({ id: 's3', projectId: 'p1', title: 'Still here' })];
  let projects = [live, repo, box];
  return createFakeHost({
    'project.list': (p) => projects.filter((x) => p.includeArchived || !x.archived),
    'session.list': (p) => sessions.filter((x) => p.includeArchived || !x.archived),
    'settings.get': () => ({ sandboxCleanupDays: 14, claudePath: '', phoneAccessDefault: 'follow-claude' }) as never,
    'session.unarchive': (p) => { sessions = sessions.map((x) => (x.id === p.sessionId ? { ...x, archived: false } : x)); return sessions.find((x) => x.id === p.sessionId)!; },
    'project.unarchive': (p) => { projects = projects.map((x) => (x.id === p.projectId ? { ...x, archived: false } : x)); return projects.find((x) => x.id === p.projectId)!; },
    'project.delete': (p) => { projects = projects.filter((x) => x.id !== p.projectId); return undefined as never; },
  });
}

describe('ticket 174 Archive page', () => {
  it('lists Projects / Sandboxes / Chats with when and why, and nothing live', async () => {
    renderWithIdx(<ArchivePage />, { client: host(), state: { view: 'archive' } });
    const sandboxes = await screen.findByRole('list', { name: 'Archived sandboxes' });
    expect(within(sandboxes).getByText(/auto-archived: idle 14 days/)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Archived projects' })).getByText(/archived by you/)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Archived chats' })).getByText('Fix the login bug')).toBeInTheDocument();
    expect(screen.queryByText('Still here')).toBeNull();
  });

  it('searches, restores one item (back in the store), and restores several at once', async () => {
    const client = host();
    const { user, store } = renderWithIdx(<ArchivePage />, { client, state: { view: 'archive' } });
    await screen.findByRole('list', { name: 'Archived chats' });
    await user.type(screen.getByRole('searchbox', { name: 'Search the archive' }), 'login');
    expect(screen.queryByText('old-site')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Restore Fix the login bug' }));
    await waitFor(() => expect(store.getState().sessions.s1).toMatchObject({ archived: false }));
    expect(client.calls.filter((c) => c.method === 'session.unarchive').map((c) => c.params)).toEqual([{ sessionId: 's1' }]);
    await user.clear(screen.getByRole('searchbox', { name: 'Search the archive' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Select all shown' }));
    await user.click(screen.getByRole('button', { name: 'Restore 2 selected' }));
    await waitFor(() => expect(screen.getByText('Nothing archived')).toBeInTheDocument());
    expect(client.calls.filter((c) => c.method === 'project.unarchive').map((c) => c.params)).toEqual([{ projectId: 'p3' }, { projectId: 'p2' }]);
  });

  it('Delete… is only here and asks first', async () => {
    const client = host();
    const { user } = renderWithIdx(<ArchivePage />, { client, state: { view: 'archive' } });
    await user.click(await screen.findByRole('button', { name: 'Delete old-site…' }));
    expect(client.calls.some((c) => c.method === 'project.delete')).toBe(false);
    expect(screen.getByText(/Your folder \(\/code\/old-site\) is not touched/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'project.delete').map((c) => c.params)).toEqual([{ projectId: 'p2' }]));
  });

  it('the sidebar always shows Archived (N) and opens the page', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { client: host() });
    const entry = await screen.findByRole('button', { name: 'Archived (3)' });
    await user.click(entry);
    expect(store.getState().view).toBe('archive');
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Sidebar } from '../sidebar/Sidebar';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ArchivedTab } from './ArchivedTab';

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
  it('lists one line per item with kind, project, when and why, and nothing live', async () => {
    renderWithIdx(<ArchivedTab />, { client: host(), state: { view: 'archive' } });
    const table = await screen.findByRole('table', { name: 'Archived items' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    // newest archive first
    expect(rows.map((r) => r.getAttribute('data-archive-row'))).toEqual(['project:p3', 'session:s1', 'project:p2']);
    expect(within(rows[0]!).getByText(/auto-archived: idle 14 days/)).toBeInTheDocument();
    expect(within(rows[0]!).getAllByText('Sandbox')).toHaveLength(2); // Kind and Project
    expect(within(rows[1]!).getByText('Chat')).toBeInTheDocument();
    expect(within(rows[2]!).getByText(/archived by you/)).toBeInTheDocument();
    expect(screen.queryByText('Still here')).toBeNull();
    // ticket 1806: the columns read in Title Case.
    expect(within(table).getByRole('columnheader', { name: /^By/ })).toBeInTheDocument();
  });

  it('sorts by a column header and flips on a second click', async () => {
    const { user } = renderWithIdx(<ArchivedTab />, { client: host(), state: { view: 'archive' } });
    await screen.findByRole('table', { name: 'Archived items' });
    const order = () => screen.getAllByRole('row').slice(1).map((r) => r.getAttribute('data-archive-row'));
    await user.click(screen.getByRole('button', { name: 'Name' }));
    expect(order()).toEqual(['project:p3', 'session:s1', 'project:p2']); // Experiment, Fix the login bug, old-site
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'ascending');
    await user.click(screen.getByRole('button', { name: 'Name' }));
    expect(order()).toEqual(['project:p2', 'session:s1', 'project:p3']);
  });

  it('searches, restores one item (back in the store), and restores several at once', async () => {
    const client = host();
    const { user, store } = renderWithIdx(<ArchivedTab />, { client, state: { view: 'archive' } });
    await screen.findByRole('table', { name: 'Archived items' });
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

  it('every row has Restore; ⋯ only on projects and sandboxes; Delete… lives in ⋯ and asks first', async () => {
    const client = host();
    const { user } = renderWithIdx(<ArchivedTab />, { client, state: { view: 'archive' } });
    await screen.findByRole('table', { name: 'Archived items' });
    expect(screen.getAllByRole('button', { name: /^Restore / })).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: /^More for / }).map((b) => b.getAttribute('aria-label'))).toEqual(['More for Experiment', 'More for old-site']);
    await user.click(screen.getByRole('button', { name: 'More for old-site' }));
    await user.click(await screen.findByRole('menuitem', { name: /Delete…/ }));
    expect(client.calls.some((c) => c.method === 'project.delete')).toBe(false);
    expect(screen.getByText(/The folder is not touched/)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('Folder:');
    expect(screen.getByText(/Its chats are kept in the Archive/)).toBeInTheDocument(); // ticket 655
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'project.delete').map((c) => c.params)).toEqual([{ projectId: 'p2' }]));
  });

  it('IDX-655: a chat is never deleted: its row has Restore only, no ⋯ and no Delete…', async () => {
    const client = host();
    renderWithIdx(<ArchivedTab />, { client, state: { view: 'archive' } });
    const table = await screen.findByRole('table', { name: 'Archived items' });
    const chat = within(table).getAllByRole('row').find((r) => r.getAttribute('data-archive-row') === 'session:s1')!;
    expect(within(chat).getByRole('button', { name: 'Restore Fix the login bug' })).toBeInTheDocument();
    expect(within(chat).queryByRole('button', { name: /^More for / })).toBeNull();
    expect(screen.queryByText(/Delete/)).toBeNull();
    expect(screen.getByTestId('projects-archive-rule')).toHaveTextContent('Archived after');
  });

  it('IDX-655: a quick chat (a chat with no project) has no ⋯ either', async () => {
    const quick = makeProject({ id: 'q1', name: 'Quick question', kind: 'sandbox', quick: true, path: '/sb/q1', archived: true, archivedAt: 6000, archivedReason: 'you' });
    const client = createFakeHost({
      'project.list': (p) => [quick].filter((x) => p.includeArchived || !x.archived),
      'session.list': () => [],
      'settings.get': () => ({ sandboxCleanupDays: 14, claudePath: '', phoneAccessDefault: 'follow-claude' }) as never,
    });
    renderWithIdx(<ArchivedTab />, { client, state: { view: 'archive' } });
    await screen.findByRole('table', { name: 'Archived items' });
    expect(screen.getByRole('button', { name: /^Restore / })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^More for / })).toBeNull();
  });

  it('ticket 655: a chat whose project was deleted is listed "from <name> · deleted project" and can be restored', async () => {
    const kept = makeSession({ id: 'k1', projectId: 'gone', title: 'Kept chat', archived: true, archivedAt: 7000, archivedReason: 'you', fromProject: 'old-api' });
    let sessions = [kept];
    const client = createFakeHost({
      'project.list': () => [],
      'session.list': (p) => sessions.filter((x) => p.includeArchived || !x.archived),
      'settings.get': () => ({ sandboxCleanupDays: 14, claudePath: '', phoneAccessDefault: 'follow-claude' }) as never,
      'session.unarchive': (p) => { sessions = sessions.map((x) => (x.id === p.sessionId ? { ...x, archived: false, fromProject: undefined } : x)); return sessions[0]!; },
    });
    const { user } = renderWithIdx(<ArchivedTab />, { client, state: { view: 'archive' } });
    expect(await screen.findByText('old-api · deleted project')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore Kept chat' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.unarchive').map((c) => c.params)).toEqual([{ sessionId: 'k1' }]));
  });

  it('IDX-1165: the sidebar has no Archived entry any more, and still keeps the per-project archive counts', async () => {
    const { store } = renderWithIdx(<Sidebar />, { client: host() });
    await waitFor(() => expect(store.getState().archiveByProject).toEqual({ p1: 1 }));
    expect(document.querySelector('[data-archived-entry]')).toBeNull();
  });
});

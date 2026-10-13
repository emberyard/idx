import { screen, waitFor, within } from '@testing-library/react';
import { LIST_CAPS } from '#config';
import { ArchiveSettings } from './Archive';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';

const ui = <><SettingsNav /><SettingsView /></>;

function host() {
  const live = makeProject({ id: 'p1', name: 'idx', path: '/code/idx' });
  const gone = makeProject({ id: 'p2', name: 'old-site', path: '/code/old-site', archived: true });
  const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Fix the login bug', archived: true, lastEventAt: 1000 });
  const s2 = makeSession({ id: 's2', projectId: 'p2', title: 'Draft the README', archived: true, lastEventAt: 2000 });
  const s3 = makeSession({ id: 's3', projectId: 'p1', title: 'Still here', archived: false });
  return createFakeHost({
    'project.list': (p) => [live, gone].filter((x) => p.includeArchived || !x.archived),
    'session.list': (p) => [s1, s2, s3].filter((x) => p.includeArchived || !x.archived),
    'session.unarchive': (p) => ({ ...(p.sessionId === 's1' ? s1 : s2), archived: false }),
    'project.unarchive': (p) => ({ ...(p.projectId === 'p2' ? gone : live), archived: false }),
  });
}

describe('Settings ▸ Archive', () => {
  it('lists archived projects and sessions (newest first) and nothing that is live', async () => {
    const client = host();
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    expect(screen.getByRole('heading', { name: 'Archive' })).toBeInTheDocument();
    const projects = await screen.findByRole('list', { name: 'Archived projects' });
    expect(within(projects).getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringContaining('old-site')]);
    const sessions = screen.getByRole('list', { name: 'Archived chats' });
    const rows = within(sessions).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Draft the README'), expect.stringContaining('Fix the login bug')]);
    expect(rows[0]).toHaveTextContent('old-site');
    expect(screen.queryByText('Still here')).toBeNull();
    expect(client.calls.find((c) => c.method === 'session.list')?.params).toEqual({ includeArchived: true });
  });

  it('Restore calls the host, drops the row and puts the item back in the store', async () => {
    const client = host();
    const { user, store } = renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'archive' } });
    const sessions = await screen.findByRole('list', { name: 'Archived chats' });
    await user.click(within(sessions).getByRole('button', { name: 'Restore Fix the login bug' }));
    expect(client.calls.filter((c) => c.method === 'session.unarchive').map((c) => c.params)).toEqual([{ sessionId: 's1' }]);
    await waitFor(() => expect(within(sessions).queryByText('Fix the login bug')).toBeNull());
    expect(store.getState().sessions.s1).toMatchObject({ archived: false });
    const projects = screen.getByRole('list', { name: 'Archived projects' });
    await user.click(within(projects).getByRole('button', { name: 'Restore old-site' }));
    expect(client.calls.filter((c) => c.method === 'project.unarchive').map((c) => c.params)).toEqual([{ projectId: 'p2' }]);
    await waitFor(() => expect(screen.getByText('No archived projects')).toBeInTheDocument());
    expect(store.getState().projects.p2).toMatchObject({ archived: false });
  });

  it('restoring a session whose project is archived also brings the project back', async () => {
    const client = host();
    const { user, store } = renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'archive' } });
    const sessions = await screen.findByRole('list', { name: 'Archived chats' });
    await user.click(within(sessions).getByRole('button', { name: 'Restore Draft the README' }));
    await waitFor(() => expect(screen.getByText('No archived projects')).toBeInTheDocument());
    expect(store.getState().projects.p2).toMatchObject({ archived: false });
  });

  it('shows an empty state when nothing is archived', async () => {
    const client = createFakeHost();
    renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'archive' } });
    expect(await screen.findByText('Nothing archived')).toBeInTheDocument();
  });
});

describe('ticket 76 archive scale', () => {
  it('300 archived chats: capped with Show all, filterable', async () => {
    const sessions = Array.from({ length: 300 }, (_, i) => makeSession({ id: `a${i}`, projectId: 'p1', title: `Old chat ${i}`, archived: true }));
    const client = createFakeHost({ 'project.list': () => [], 'session.list': () => sessions });
    const { user } = renderWithIdx(<ArchiveSettings />, { client });
    const list = await screen.findByRole('list', { name: 'Archived chats' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(LIST_CAPS.archive);
    await user.type(screen.getByRole('searchbox', { name: 'Filter archived chats' }), 'Old chat 299');
    expect(within(screen.getByRole('list', { name: 'Archived chats' })).getAllByRole('listitem')).toHaveLength(1);
  });
});

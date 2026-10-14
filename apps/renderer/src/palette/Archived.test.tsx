import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CommandPalette } from './CommandPalette';

const state = {
  paletteOpen: true, activeProjectId: null,
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo' }) },
  sessions: {},
};
const old = makeSession({ id: 's9', projectId: 'p1', title: 'Rewrite the parser', archived: true, archivedAt: 1000, archivedReason: 'you' });
const host = () => createFakeHost({
  'project.list': () => [state.projects.p1],
  'session.list': (p) => (p.includeArchived ? [old] : []),
  'session.terminalChats': () => [],
  'session.unarchive': () => ({ ...old, archived: false }),
  'settings.get': () => ({ sandboxCleanupDays: 14, claudePath: '', phoneAccessDefault: 'follow-claude' }) as never,
});

describe('ticket 174: ⌘K and the archive', () => {
  it('has Show archived (N), finds an archived item with an Archived tag, and Enter restores and opens it', async () => {
    const client = host();
    const { user, store } = renderWithIdx(<CommandPalette />, { client, state });
    expect(await screen.findByRole('option', { name: /Show archived \(1\)/ })).toBeInTheDocument();
    await user.type(screen.getByRole('textbox'), 'parser');
    const group = await screen.findByRole('group', { name: 'Archived' });
    const option = within(group).getByRole('option', { name: /Rewrite the parser/ });
    expect(option).toHaveTextContent('Archived');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.unarchive').map((c) => c.params)).toEqual([{ sessionId: 's9' }]));
    await waitFor(() => expect(store.getState().sessions.s9).toMatchObject({ archived: false }));
  });
  it('archived items stay out of the empty-query list', async () => {
    renderWithIdx(<CommandPalette />, { client: host(), state });
    await screen.findByRole('option', { name: /Show archived/ });
    expect(screen.queryByRole('group', { name: 'Archived' })).toBeNull();
  });
});

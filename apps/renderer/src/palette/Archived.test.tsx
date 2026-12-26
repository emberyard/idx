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
  it('has Show archived (N), finds an archived item with an Archived tag, and Enter opens it to read; looking never restores (ticket 1946)', async () => {
    const client = host();
    const { user, store } = renderWithIdx(<CommandPalette />, { client, state });
    // the empty box shows only the top commands; the Commands filter lists every one.
    await user.keyboard('{Tab}'); // an empty box draws no filters until Tab
    await user.click(screen.getByTestId('palette-kind-commands'));
    expect(await screen.findByRole('option', { name: /Archive \(1\)/ })).toBeInTheDocument();
    await user.click(screen.getByTestId('palette-kind-all'));
    await user.type(screen.getByRole('textbox'), 'parser');
    const group = await screen.findByRole('group', { name: 'Archive' });
    const option = within(group).getByRole('option', { name: /Rewrite the parser/ });
    expect(option).toHaveTextContent('Archive');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(store.getState().archivedRead).toMatchObject({ projectId: 'p1', sessionId: 's9' }));
    expect(store.getState().paletteOpen).toBe(false);
    expect(client.calls.filter((c) => c.method === 'session.unarchive')).toEqual([]);
  });
  it('archived items stay out of the empty-query list', async () => {
    const { user } = renderWithIdx(<CommandPalette />, { client: host(), state });
    await user.keyboard('{Tab}'); // an empty box draws no filters until Tab
    await user.click(screen.getByTestId('palette-kind-commands'));
    await screen.findByRole('option', { name: /^Archive/ });
    await user.click(screen.getByTestId('palette-kind-all'));
    expect(screen.queryByRole('group', { name: 'Archive' })).toBeNull();
    expect(screen.queryByRole('option', { name: /Rewrite the parser/ })).toBeNull();
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import { PALETTE_VIEW } from '@idx/protocol/config-settings-search';
import { describe, expect, it } from 'vitest';
import type { TerminalChat } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CommandPalette } from './CommandPalette';

const state = {
  paletteOpen: true, activeProjectId: null,
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Open already' }) },
};
const chats: TerminalChat[] = [
  { providerSessionId: 'prov-a', title: 'Refactor auth', lastModified: Date.now() - 120_000, projectId: 'p1' },
  { providerSessionId: 'prov-b', title: 'Open already', lastModified: Date.now() - 60_000, projectId: 'p1', sessionId: 's1' },
];

describe('ticket 63: ⌘K chats started elsewhere (ticket 1327: headed "Outside", not "From terminal")', () => {
  it('lists recent terminal chats (title, project, age) and filters them by the query', async () => {
    const client = createFakeHost({ 'session.terminalChats': () => chats });
    const { user } = renderWithIdx(<CommandPalette />, { client, state });
    expect(client.calls).toContainEqual({ method: 'session.terminalChats', params: { recentOnly: true, limit: 8 } });
    // an empty box is a short start; they are under the Chats filter (Started elsewhere has its own filter only with its Labs switch on).
    expect(screen.queryByRole('group', { name: PALETTE_VIEW.copy.kinds.elsewhere })).toBeNull();
    await user.keyboard('{Tab}'); // shows the filters and picks Chats
    await user.click(screen.getByTestId('palette-kind-chats'));
    expect(screen.getByRole('textbox')).toHaveFocus();
    const group = await screen.findByRole('group', { name: PALETTE_VIEW.copy.kinds.elsewhere });
    // ticket 935: the age in the sidebar's form, in its own column.
    const row = within(group).getByRole('option', { name: /Refactor auth/ });
    expect(row.querySelector('[data-palette-project]')).toHaveTextContent('site');
    expect(row.querySelector('[data-option-meta]')).toHaveTextContent(/^2m$/);
    await user.type(screen.getByRole('textbox'), 'refactor');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('Refactor auth')]);
  });
  it('selecting one IDX does not hold imports it, then opens it', async () => {
    const client = createFakeHost({
      'session.terminalChats': () => chats,
      'session.importTerminal': (p) => makeSession({ id: 'imp', projectId: p.projectId, providerSessionId: p.providerSessionId }),
    });
    const { user, store } = renderWithIdx(<CommandPalette />, { client, state });
    await user.type(screen.getByRole('textbox'), 'Refactor');
    await screen.findByRole('group', { name: PALETTE_VIEW.copy.kinds.elsewhere });
    await user.keyboard('{Enter}');
    expect(client.calls).toContainEqual({ method: 'session.importTerminal', params: { projectId: 'p1', providerSessionId: 'prov-a', permissionMode: expect.any(String) } });
    await waitFor(() => expect(store.getState().activeSessionByProject.p1).toBe('imp'));
  });
  it('one already open in IDX opens that chat (no second import)', async () => {
    const client = createFakeHost({ 'session.terminalChats': () => chats });
    const { user, store } = renderWithIdx(<CommandPalette />, { client, state });
    await user.type(screen.getByRole('textbox'), 'open already');
    const group = await screen.findByRole('group', { name: PALETTE_VIEW.copy.kinds.elsewhere });
    await user.click(within(group).getByRole('option', { name: /Open already/ }));
    expect(client.calls.some((c) => c.method === 'session.importTerminal')).toBe(false);
    expect(store.getState().activeSessionByProject.p1).toBe('s1');
  });
});

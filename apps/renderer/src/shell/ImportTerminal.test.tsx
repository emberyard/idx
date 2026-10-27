import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectStrip as Strip } from './ProjectStrip';
import { ImportFromTerminal } from './ImportTerminalDialog';

/** ticket 113: the menu lives on every place; the dialog is mounted once for the window. */
const ProjectStrip = () => <><Strip /><ImportFromTerminal /></>;
import { createFakeHost } from '../test/fakeHost';
import type { TerminalChat } from '../host/rpc';

const state = {
  windowProjectIds: ['p1'], activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/r/site' }) },
};
const now = Date.now();
const rows: TerminalChat[] = [
  { providerSessionId: 'old', title: 'Older chat', lastModified: now - 3 * 3_600_000, projectId: 'p1' },
  { providerSessionId: 'new', title: 'Fix the build', lastModified: now - 60_000, projectId: 'p1', gitBranch: 'main', firstPrompt: 'the build fails on CI' },
];
const openImport = async (user: ReturnType<typeof renderWithIdx>['user']) => {
  await user.click(screen.getByRole('button', { name: 'site: project actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'More' })); // ticket 639: a rare row, under More ▸
  await user.click(screen.getByRole('menuitem', { name: 'Import from terminal…' }));
  return screen.getByRole('dialog', { name: 'Import from terminal' });
};

describe('ticket 63: project menu ▸ Import from terminal…', () => {
  it('lists the folder\'s terminal chats newest first (time, branch, first prompt) and opens one by importing it', async () => {
    const client = createFakeHost({
      'session.terminalChats': () => rows,
      'session.importTerminal': (p) => makeSession({ id: 'imp', projectId: p.projectId, providerSessionId: p.providerSessionId }),
    });
    const { user, store } = renderWithIdx(<ProjectStrip />, { client, state });
    const dialog = await openImport(user);
    expect(client.calls).toContainEqual({ method: 'session.terminalChats', params: { projectId: 'p1', limit: 30 } });
    const list = await within(dialog).findByRole('list', { name: 'Terminal chats' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((i) => i.querySelector('p')?.textContent)).toEqual(['Fix the build', 'Older chat']);
    expect(items[0]).toHaveTextContent('1m ago · main');
    expect(items[0]).toHaveTextContent('the build fails on CI');
    await user.click(within(items[0]!).getByRole('button', { name: 'Open Fix the build' }));
    expect(client.calls).toContainEqual({ method: 'session.importTerminal', params: { projectId: 'p1', providerSessionId: 'new', permissionMode: expect.any(String) } });
    expect(store.getState().activeSessionByProject.p1).toBe('imp');
    expect(screen.queryByRole('dialog', { name: 'Import from terminal' })).toBeNull();
  });
  it('empty folder: a calm empty state', async () => {
    const { user } = renderWithIdx(<ProjectStrip />, { state });
    const dialog = await openImport(user);
    expect(await within(dialog).findByText('No terminal chats for this folder yet.')).toBeInTheDocument();
  });
  it('a failed listing offers Try again', async () => {
    let fail = true;
    const client = createFakeHost({ 'session.terminalChats': () => { if (fail) throw new Error('transcripts unreadable'); return rows; } });
    const { user } = renderWithIdx(<ProjectStrip />, { client, state });
    const dialog = await openImport(user);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('transcripts unreadable');
    fail = false;
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByRole('list', { name: 'Terminal chats' })).toBeInTheDocument();
  });
  it('ticket 113: a sandbox offers Import too (one menu for every place)', async () => {
    const { user } = renderWithIdx(<ProjectStrip />, { state: { ...state, projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'sandbox', quick: false }) } } });
    await user.click(screen.getByRole('button', { name: 'site: project actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'More' }));
    expect(screen.getByRole('menuitem', { name: 'Import from terminal…' })).toBeInTheDocument();
  });
});

import { PROJECTS_PAGE } from '#config';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { draftMemory } from '../store/restoreMemory';
import { stashed } from '../composer/stash';
import { ContextStrip } from '../composer/ContextStrip';
import { ChatView } from '../app/ChatView';

const now = Date.now();
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', lastOpenedAt: now - 1000 }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', lastOpenedAt: now - 5000 }),
  p3: makeProject({ id: 'p3', name: 'closed', kind: 'repo', lastOpenedAt: now }),
};

async function openChip(user: { click: (el: Element) => Promise<void> }) {
  await user.click(screen.getByRole('button', { name: new RegExp(`^${PROJECTS_PAGE.inAria}: `) }));
}

describe('New chat place line', () => {
  it('shows In: No project when nothing is in front, and offers every known project', async () => {
    const { user } = renderWithIdx(<ContextStrip />, { state: { projects, windowProjectIds: ['p2', 'p1'], activeProjectId: null, homeIn: null } });
    expect(screen.getByRole('button', { name: new RegExp(`^${PROJECTS_PAGE.inAria}: `) })).toHaveTextContent(/^No project$/);
    await openChip(user);
    expect(screen.getByRole('menuitemcheckbox', { name: 'idx' })).toBeInTheDocument();
    expect(screen.getByRole('menuitemcheckbox', { name: 'website' })).toBeInTheDocument();
    expect(screen.getByRole('menuitemcheckbox', { name: 'closed' })).toBeInTheDocument();
  });

  it('follows the project in front, and choosing No project is kept', async () => {
    const { user, store } = renderWithIdx(<ContextStrip />, { state: { projects, windowProjectIds: ['p1', 'p2'], activeProjectId: 'p1', activeSessionByProject: { p1: null }, homeIn: 'p1' } });
    expect(screen.getByRole('button', { name: new RegExp(`^${PROJECTS_PAGE.inAria}: `) })).toHaveTextContent(/^In idx$/);
    await openChip(user);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'No project' }));
    expect(store.getState().homeIn).toBeNull();
    expect(store.getState().activeProjectId).toBeNull();
    expect(screen.getByRole('button', { name: new RegExp(`^${PROJECTS_PAGE.inAria}: `) })).toHaveTextContent(/^No project$/);
  });

  it('choosing a project opens that project\'s blank chat and carries what was typed; nothing is created', async () => {
    draftMemory.set('', { text: 'fix the login', attachments: [] }, true);
    const { user, store, client } = renderWithIdx(<ContextStrip />, { state: { projects, windowProjectIds: ['p1', 'p2'], activeProjectId: null, homeIn: null } });
    await openChip(user);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'website' }));
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p2'));
    expect(store.getState().homeIn).toBe('p2');
    expect(store.getState().activeSessionByProject.p2 ?? null).toBeNull();
    expect(draftMemory.get('p2')?.text).toBe('fix the login');
    expect(client.calls.map((c) => c.method)).not.toContain('session.create');
    draftMemory.set('', { text: '', attachments: [] }, true);
    draftMemory.set('p2', { text: '', attachments: [] }, true);
  });
});

describe('changing the place never loses words', () => {
  it('stashes what waited in the chosen place, and leaves it alone when nothing was typed', async () => {
    draftMemory.set('p2', { text: 'older note', attachments: [] }, true);
    const { user, store } = renderWithIdx(<ContextStrip />, { state: { projects, windowProjectIds: ['p1', 'p2'], activeProjectId: null, homeIn: null } });
    await openChip(user);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'website' }));
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p2'));
    expect(draftMemory.get('p2')?.text).toBe('older note');
    draftMemory.set('', { text: 'new words', attachments: [] }, true);
    store.setState({ activeProjectId: null, homeIn: null });
    await openChip(user);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'website' }));
    await waitFor(() => expect(draftMemory.get('p2')?.text).toBe('new words'));
    expect(stashed('p2').at(-1)?.text).toBe('older note');
    draftMemory.set('p2', { text: '', attachments: [] }, true);
  });
});

describe('a first message follows the place chip', () => {
  it('stays out of a project when the chip says No project, and stays in the project when the chip names one', async () => {
    const claude = makeProfile();
    const quick = renderWithIdx(<ChatView />, {
      state: { projects, windowProjectIds: ['p2', 'p1'], activeProjectId: null, homeIn: null, profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id }, sessions: {}, messages: {} },
    });
    expect(screen.getByRole('button', { name: new RegExp(PROJECTS_PAGE.inAria) })).toHaveTextContent(/^No project$/);
    (quick.client.handlers as Record<string, (p: unknown) => unknown>)['session.quickStart'] = () => ({ project: makeProject({ id: 'q1', kind: 'sandbox', quick: true }), session: makeSession({ id: 's9', projectId: 'q1' }) });
    await quick.user.type(screen.getByRole('textbox', { name: 'Message' }), 'hello there{Enter}');
    await waitFor(() => expect(quick.client.calls.some((c) => c.method === 'session.quickStart')).toBe(true));
    expect(quick.client.calls.some((c) => c.method === 'session.create')).toBe(false);
    quick.unmount();

    const inProject = renderWithIdx(<ChatView />, {
      state: { projects, windowProjectIds: ['p1', 'p2'], activeProjectId: 'p1', homeIn: 'p1', activeSessionByProject: { p1: null }, profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id }, sessions: {}, messages: {} },
    });
    expect(screen.getByRole('button', { name: new RegExp(PROJECTS_PAGE.inAria) })).toHaveTextContent(/^In idx$/);
    (inProject.client.handlers as Record<string, (p: unknown) => unknown>)['session.create'] = () => makeSession({ id: 's1', projectId: 'p1' });
    await inProject.user.type(screen.getAllByRole('textbox', { name: 'Message' })[0]!, 'in the project{Enter}');
    await waitFor(() => expect(inProject.client.calls.some((c) => c.method === 'session.create')).toBe(true));
    expect(inProject.client.calls.find((c) => c.method === 'session.create')?.params).toMatchObject({ projectId: 'p1' });
    expect(inProject.client.calls.some((c) => c.method === 'session.quickStart')).toBe(false);
  });
});

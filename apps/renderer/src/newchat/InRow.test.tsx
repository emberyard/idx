import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { draftMemory } from '../store/restoreMemory';
import { InRow } from './InRow';

const now = Date.now();
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', lastOpenedAt: now - 1000 }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', lastOpenedAt: now - 5000 }),
  p3: makeProject({ id: 'p3', name: 'closed', kind: 'repo', lastOpenedAt: now }),
};

describe('New chat "In:" row (ticket 456)', () => {
  it('offers the open projects, most recently opened first, then No project (last); the project last in front is preselected (IDX-1183); a project not open here is not offered', () => {
    renderWithIdx(<InRow />, { state: { projects, windowProjectIds: ['p2', 'p1'], activeProjectId: null } });
    const group = screen.getByRole('radiogroup', { name: 'Where the chat goes' });
    const options = Array.from(group.querySelectorAll('[data-in-option]')).map((b) => b.getAttribute('data-in-option'));
    expect(options).toEqual(['p1', 'p2', 'none']);
    expect(screen.getByRole('radio', { name: 'No project' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /idx/ })).toBeChecked(); // lastOpenedAt: p1 is newer than p2
  });

  it('IDX-1183: with no project open the default is No project; choosing No project is kept even when projects are open', async () => {
    const empty = renderWithIdx(<InRow />, { state: { projects, windowProjectIds: [], activeProjectId: null } });
    expect(screen.getByRole('radio', { name: 'No project' })).toBeChecked();
    empty.unmount();
    const { user, store } = renderWithIdx(<InRow />, { state: { projects, windowProjectIds: ['p1', 'p2'], activeProjectId: null } });
    expect(screen.getByRole('radio', { name: /idx/ })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'No project' }));
    expect(screen.getByRole('radio', { name: 'No project' })).toBeChecked();
    expect(screen.getByRole('radio', { name: /idx/ })).not.toBeChecked();
    expect(store.getState().homeIn).toBeNull();
    expect(store.getState().activeProjectId).toBeNull(); // only the preselected value changed
  });

  it('choosing a project opens that project\'s blank chat and carries what was typed; nothing is created', async () => {
    draftMemory.set('', { text: 'fix the login', attachments: [] }, true);
    const { user, store, client } = renderWithIdx(<InRow />, { state: { projects, windowProjectIds: ['p1', 'p2'], activeProjectId: null } });
    await user.click(screen.getByRole('radio', { name: /website/ }));
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p2'));
    expect(store.getState().activeSessionByProject.p2 ?? null).toBeNull();
    expect(draftMemory.get('p2')?.text).toBe('fix the login');
    expect(client.calls.map((c) => c.method)).not.toContain('session.create');
    draftMemory.set('', { text: '', attachments: [] }, true);
    draftMemory.set('p2', { text: '', attachments: [] }, true);
  });
});

describe('IDX-1183: a first message from the New chat page goes to the preselected project', () => {
  it('starts the chat in the project last in front, not a quick chat', async () => {
    const { Composer } = await import('../composer/Composer');
    const { makeProfile, makeSession } = await import('../test/fixtures');
    const claude = makeProfile();
    const { user, client } = renderWithIdx(<Composer />, {
      state: { projects, windowProjectIds: ['p2', 'p1'], activeProjectId: null, profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id }, sessions: {}, messages: {} },
    });
    (client.handlers as Record<string, (p: unknown) => unknown>)['session.create'] = () => makeSession({ id: 's9', projectId: 'p1' });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'hello there{Enter}');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.create')).toBe(true));
    expect(client.calls.find((c) => c.method === 'session.create')?.params).toMatchObject({ projectId: 'p1' });
    expect(client.calls.some((c) => c.method === 'session.quickStart')).toBe(false);
  });
});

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
  it('offers the open projects, most recently opened first, then No project (selected, last); a project not open here is not offered', () => {
    renderWithIdx(<InRow />, { state: { projects, windowProjectIds: ['p2', 'p1'], activeProjectId: null } });
    const group = screen.getByRole('radiogroup', { name: 'Where the chat goes' });
    const options = Array.from(group.querySelectorAll('[data-in-option]')).map((b) => b.getAttribute('data-in-option'));
    expect(options).toEqual(['p1', 'p2', 'none']);
    expect(screen.getByRole('radio', { name: 'No project' })).toBeChecked();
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

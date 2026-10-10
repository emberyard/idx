import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Sidebar } from './Sidebar';

const base = { activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', name: 'idx' }) } };

describe('Sidebar states', () => {
  it('loading', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, sessionsLoad: { p1: { status: 'loading', error: null } } } });
    expect(screen.getByRole('status', { name: 'Loading sessions' })).toBeInTheDocument();
  });
  it('error with retry', async () => {
    const client = createFakeHost();
    const { user } = renderWithIdx(<Sidebar />, { client, state: { ...base, sessionsLoad: { p1: { status: 'error', error: 'host gone' } } } });
    expect(screen.getByRole('alert')).toHaveTextContent('host gone');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(client.calls[0]).toEqual({ method: 'session.list', params: { projectId: 'p1' } });
  });
  it('empty', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, sessionsLoad: { p1: { status: 'ready', error: null } } } });
    expect(screen.getByRole('status')).toHaveTextContent('No sessions in this project');
  });
  it('populated: groups in order, Settled collapsed, click selects', async () => {
    const now = Date.now();
    const sessions = {
      a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', status: 'needs_you', lastEventAt: now }),
      b: makeSession({ id: 'b', projectId: 'p1', title: 'Write docs', status: 'working', lastEventAt: now }),
      c: makeSession({ id: 'c', projectId: 'p1', title: 'Old spike', status: 'done', lastEventAt: now - 3 * 86_400_000 }),
    };
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...base, sessions, sessionsLoad: { p1: { status: 'ready', error: null } } } });
    const headers = screen.getAllByRole('button', { expanded: true }).map((b) => b.textContent);
    expect(headers).toEqual(['Needs you (1)', 'Working (1)']);
    const settled = screen.getByRole('button', { name: 'Settled (1)' });
    expect(settled).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Old spike')).toBeNull();
    await user.click(settled);
    expect(screen.getByText('Old spike')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Fix login/ }));
    expect(store.getState().activeSessionByProject.p1).toBe('a');
    expect(screen.getByRole('button', { name: /Fix login/ })).toHaveAttribute('aria-current', 'true');
  });
});

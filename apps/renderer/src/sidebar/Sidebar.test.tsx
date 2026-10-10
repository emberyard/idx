import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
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
  it('session rows show the permission mode word; bypass in danger colour', () => {
    const now = Date.now();
    const sessions = {
      a: makeSession({ id: 'a', projectId: 'p1', title: 'Edits', status: 'working', lastEventAt: now, permissionMode: 'accept-edits' }),
      b: makeSession({ id: 'b', projectId: 'p1', title: 'Yolo', status: 'working', lastEventAt: now, permissionMode: 'bypass' }),
      c: makeSession({ id: 'c', projectId: 'p1', title: 'Legacy', status: 'working', lastEventAt: now }),
    };
    renderWithIdx(<Sidebar />, { state: { ...base, sessions, sessionsLoad: { p1: { status: 'ready', error: null } } } });
    expect(screen.getByRole('button', { name: /Edits/ })).toHaveTextContent('accept edits · claude');
    expect(screen.getByRole('button', { name: /Legacy/ })).toHaveTextContent('ask · claude');
    expect(screen.getByText('bypass')).toHaveClass('text-error-foreground');
  });
  it('session rows name the model in use from the cached list, never a hardcoded id', () => {
    const now = Date.now();
    const sessions = {
      a: makeSession({ id: 'a', projectId: 'p1', title: 'Uses default', lastEventAt: now }),
      b: makeSession({ id: 'b', projectId: 'p1', title: 'Picked one', model: 'fam-b', lastEventAt: now }),
    };
    const models = [
      { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'fam-a-5-5', isDefault: true },
      { value: 'fam-a', displayName: 'Fam A 5.5', resolvedModel: 'fam-a-5-5' },
      { value: 'fam-b', displayName: 'Fam B 4.6', resolvedModel: 'fam-b-4-6' },
    ];
    renderWithIdx(<Sidebar />, { state: { ...base, sessions, models, sessionsLoad: { p1: { status: 'ready', error: null } } } });
    expect(screen.getByRole('button', { name: /Uses default/ })).toHaveTextContent('Fam A 5.5');
    expect(screen.getByRole('button', { name: /Picked one/ })).toHaveTextContent('Fam B 4.6');
  });
  it('session rows say "Model: default" before any list was cached', () => {
    const sessions = { a: makeSession({ id: 'a', projectId: 'p1', title: 'Fresh', lastEventAt: Date.now() }) };
    renderWithIdx(<Sidebar />, { state: { ...base, sessions, sessionsLoad: { p1: { status: 'ready', error: null } } } });
    expect(screen.getByRole('button', { name: /Fresh/ })).toHaveTextContent('Model: default');
  });
  it('a finished session sits in Idle (or Settled) with a subtle "finished" marker, not under Needs you', async () => {
    const now = Date.now();
    const sessions = {
      a: makeSession({ id: 'a', projectId: 'p1', title: 'Recent win', status: 'done', lastEventAt: now }),
      b: makeSession({ id: 'b', projectId: 'p1', title: 'Old win', status: 'done', lastEventAt: now - 3 * 86_400_000 }),
    };
    const { user } = renderWithIdx(<Sidebar />, { state: { ...base, sessions, sessionsLoad: { p1: { status: 'ready', error: null } } } });
    expect(screen.queryByRole('button', { name: /Needs you/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Idle (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Recent win/ })).toHaveTextContent('finished');
    await user.click(screen.getByRole('button', { name: 'Settled (1)' }));
    expect(screen.getByRole('button', { name: /Old win/ })).toHaveTextContent('finished');
  });
});

describe('Sidebar sandbox header', () => {
  it('a sandbox shows a Sandbox badge and Promote to folder… (folder picked via the bridge)', async () => {
    vi.mocked(pm().pickFolder).mockResolvedValueOnce('/Users/me/Code');
    const client = createFakeHost({ 'project.promote': (p) => makeProject({ id: p.projectId, name: 'notes', kind: 'repo', path: '/Users/me/Code/notes' }) });
    const { user, store } = renderWithIdx(<Sidebar />, { client, state: { ...base, sessionsLoad: { p1: { status: 'ready', error: null } } } });
    expect(screen.getByText('Sandbox')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Promote to folder…' }));
    expect(pm().pickFolder).toHaveBeenCalled();
    expect(client.calls.find((c) => c.method === 'project.promote')?.params).toEqual({ projectId: 'p1', destDir: '/Users/me/Code' });
    expect(store.getState().projects.p1?.kind).toBe('repo');
    expect(screen.queryByText('Sandbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Promote to folder…' })).toBeNull();
  });
  it('a real project has neither', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) } } });
    expect(screen.queryByText('Sandbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Promote to folder…' })).toBeNull();
  });
});

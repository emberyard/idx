import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { RENDERER } from '#config';
import { describe, expect, it, vi } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Sidebar } from './Sidebar';

// recentLoad ready: the Chats list's one cross-project session.list is not what these tests watch.
const base = { activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) }, recentLoad: { status: 'ready' as const, error: null } };

describe('Sidebar states', () => {
  it('loading', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, sessionsLoad: { p1: { status: 'loading', error: null } } } });
    expect(screen.getByRole('status', { name: 'Loading chats' })).toBeInTheDocument();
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
    expect(screen.getByRole('status')).toHaveTextContent('No chats in this project yet');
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
  it('session rows name the model only when it is not the default (from the cached list, never a hardcoded id)', () => {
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
    expect(screen.getByRole('button', { name: /Uses default/ })).not.toHaveTextContent('Fam A 5.5');
    expect(screen.getByRole('button', { name: /Picked one/ })).toHaveTextContent('Fam B 4.6');
  });
  it('before any list was cached a default session says nothing about its model', () => {
    const sessions = { a: makeSession({ id: 'a', projectId: 'p1', title: 'Fresh', lastEventAt: Date.now() }) };
    renderWithIdx(<Sidebar />, { state: { ...base, sessions, sessionsLoad: { p1: { status: 'ready', error: null } } } });
    expect(screen.getByRole('button', { name: /Fresh/ })).not.toHaveTextContent('Model: default');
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

describe('Sidebar: quick chats live in a Chats list (D1)', () => {
  const chats = {
    p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }),
    ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`c${i}`, makeProject({ id: `c${i}`, name: `chat-${i}`, kind: 'sandbox', createdAt: i, lastOpenedAt: i })])),
  };
  const chatSessions = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`s${i}`, makeSession({ id: `s${i}`, projectId: `c${i}`, title: `Chat ${i}`, lastEventAt: i,
    status: i === 9 ? 'working' as const : 'idle' as const })]));
  const state = { ...base, projects: chats, sessions: chatSessions, recentLoad: { status: 'ready' as const, error: null }, sessionsLoad: { p1: { status: 'ready' as const, error: null } } };

  it('newest first with status dots; "Show all" reveals the rest; a row opens the chat without a strip tab', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state });
    const list = screen.getByRole('list', { name: 'Chats' });
    const titles = within(list).getAllByRole('button', { name: /Chat \d/ }).map((b) => b.textContent?.match(/Chat \d/)?.[0]);
    expect(titles).toEqual(['Chat 9', 'Chat 8', 'Chat 7', 'Chat 6', 'Chat 5', 'Chat 4', 'Chat 3', 'Chat 2'].slice(0, RENDERER.chatsList.visible));
    expect(within(list).getAllByRole('img', { name: 'Working' })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Show all 10 chats…' }));
    expect(within(list).getAllByRole('button', { name: /Chat \d/ })).toHaveLength(10);
    await user.click(within(list).getByRole('button', { name: /Chat 3/ }));
    expect(store.getState().activeProjectId).toBe('c3');
    expect(store.getState().activeSessionByProject.c3).toBe('s3');
    expect(store.getState().pinnedChats).toEqual([]);
  });
  it('a chat with more than one session (⌘T, Fork) keeps its session list and New session above the Chats list', () => {
    const two = { ...chatSessions, x1: makeSession({ id: 'x1', projectId: 'c9', title: 'Older in c9', lastEventAt: Date.now() - 1000 }) };
    renderWithIdx(<Sidebar />, { state: { ...state, sessions: two, activeProjectId: 'c9', sessionsLoad: { c9: { status: 'ready' as const, error: null } } } });
    expect(screen.getByRole('button', { name: 'New chat in this project' })).toBeInTheDocument();
    expect(screen.getAllByText('Older in c9').length).toBeGreaterThan(0);
    expect(screen.getByRole('list', { name: 'Chats' })).toBeInTheDocument();
    // IDX-54: listed once. The header is not the chat's title again, and the Chats list leaves out the chat in front.
    expect(screen.getByText('Chats in this quick chat')).toBeInTheDocument();
    expect(screen.queryByText('chat-9')).toBeNull();
    expect(within(screen.getByRole('list', { name: 'Chats' })).queryByRole('button', { name: /Chat 9/ })).toBeNull();
    expect(within(screen.getByRole('list', { name: 'Chats' })).getAllByRole('button', { name: /Chat 8/ }).length).toBeGreaterThan(0);
  });
  it('the chat in front is the selected row; its menu pins it to the strip, unpins it and promotes it', async () => {
    vi.mocked(pm().pickFolder).mockResolvedValueOnce('/Users/me/Code');
    const client = createFakeHost({ 'project.promote': (p) => makeProject({ id: p.projectId, name: 'notes', kind: 'repo', path: '/Users/me/Code/notes' }) });
    const { user, store } = renderWithIdx(<Sidebar />, { client, state: { ...state, activeProjectId: 'c9', windowProjectIds: ['p1', 'c9'], activeSessionByProject: { c9: 's9' } } });
    const row = within(screen.getByRole('list', { name: 'Chats' })).getByRole('button', { name: /Chat 9/ });
    expect(row).toHaveAttribute('aria-current', 'true');
    fireEvent.contextMenu(row);
    await user.click(await screen.findByRole('menuitem', { name: 'Pin to strip' }));
    expect(store.getState().pinnedChats).toEqual(['c9']);
    expect(within(row).getByLabelText('Pinned to strip')).toBeInTheDocument();
    fireEvent.contextMenu(row);
    await user.click(await screen.findByRole('menuitem', { name: 'Unpin from strip' }));
    expect(store.getState().pinnedChats).toEqual([]);
    fireEvent.contextMenu(row);
    await user.click(await screen.findByRole('menuitem', { name: 'Save as project…' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'project.promote')?.params).toEqual({ projectId: 'c9', destDir: '/Users/me/Code' }));
  });
  it('a real project has neither', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) } } });
    expect(screen.queryByText('Sandbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save as project…' })).toBeNull();
  });
});

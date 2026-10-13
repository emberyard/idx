import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectsHome } from './ProjectsHome';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: now - 60_000 }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/site', lastOpenedAt: now - 120_000 }),
  p3: makeProject({ id: 'p3', name: 'api', kind: 'repo', path: '/code/api', lastOpenedAt: now - 500_000 }),
  // Five quick chats that all started with "hi" (Rahul's v0.1.6 screenshot), one an untitled legacy chat.
  ...Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`c${i}`, makeProject({ id: `c${i}`, name: 'hi', kind: 'sandbox', lastOpenedAt: 0, createdAt: 0 })])),
  c6: makeProject({ id: 'c6', name: 'chat-abc234', kind: 'sandbox', lastOpenedAt: 0, createdAt: 0 }),
};
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now - 1000, status: 'working' }),
  b: makeSession({ id: 'b', projectId: 'p2', title: 'Hero', lastEventAt: now - 2000 }),
  b2: makeSession({ id: 'b2', projectId: 'p2', title: 'Footer', lastEventAt: now - 3000 }),
  ...Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`h${i}`, makeSession({ id: `h${i}`, projectId: `c${i}`, title: 'hi', lastEventAt: now - i * 60_000 })])),
  // A second conversation in one quick chat (pre-migration data): still one row for that quick chat.
  h1b: makeSession({ id: 'h1b', projectId: 'c1', title: 'hi again', lastEventAt: now - 30 * 60_000 }),
  u: makeSession({ id: 'u', projectId: 'c6', title: 'New session', lastEventAt: now - 10 * 60_000 }),
};
const state = { ...ready, projects, sessions, attention: [makeAttention({ sessionId: 'b2', projectId: 'p2', kind: 'permission' })] };

describe('Projects home (ticket 66)', () => {
  it('lists every project by recent activity with live status, chat count, last activity, Open and Open in own window', async () => {
    const { user, store } = renderWithIdx(<ProjectsHome />, { state });
    const list = screen.getByRole('list', { name: 'Projects' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('data-home-project'))).toEqual(['p1', 'p2', 'p3']);
    expect(rows[0]).toHaveTextContent('Working');
    expect(rows[0]).toHaveTextContent('1 chat');
    expect(rows[1]).toHaveTextContent('Waiting on you');
    expect(rows[1]).toHaveTextContent('2 chats');
    expect(rows[2]).toHaveTextContent('Idle');
    await user.click(within(rows[1]!).getByRole('button', { name: 'Open in own window: website' }));
    expect(pm().moveProject).toHaveBeenCalledWith('p2', expect.objectContaining({ kind: 'new-window' }));
    await user.click(within(rows[2]!).getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p3'));
  });

  it('sort and filter persist in the window nav state', async () => {
    const { user, store } = renderWithIdx(<ProjectsHome />, { state });
    await user.click(screen.getByRole('radio', { name: 'Name' }));
    expect(store.getState().nav.homeSort).toBe('name');
    expect(within(screen.getByRole('list', { name: 'Projects' })).getAllByRole('listitem').map((r) => r.getAttribute('data-home-project'))).toEqual(['p3', 'p1', 'p2']);
    await user.type(screen.getByRole('searchbox', { name: 'Filter projects and quick chats' }), 'site');
    expect(store.getState().nav.homeFilter).toBe('site');
    expect(within(screen.getByRole('list', { name: 'Projects' })).getAllByRole('listitem').map((r) => r.getAttribute('data-home-project'))).toEqual(['p2']);
  });

  it('quick chats: one row per quick chat (deduped), each with its time; untitled reads "New chat", never "New session"', async () => {
    const { user } = renderWithIdx(<ProjectsHome />, { state });
    const list = screen.getByRole('list', { name: 'Quick chats' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.getAttribute('data-home-quick-chat'))).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
    for (const r of rows) expect(r.textContent).toMatch(/\d+[smhd]|now/);
    expect(screen.queryByText('New session')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show all 6' }));
    const all = within(screen.getByRole('list', { name: 'Quick chats' })).getAllByRole('listitem');
    expect(all).toHaveLength(6);
    expect(within(all.find((r) => r.getAttribute('data-home-quick-chat') === 'c6')!).getByText('New chat')).toBeInTheDocument();
  });
});

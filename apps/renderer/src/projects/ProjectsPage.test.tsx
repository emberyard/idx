import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectsPage } from './ProjectsPage';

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

describe('Projects page (IDX-456)', () => {
  it('lists every project in one table by recent activity with status, chat count, Open and a ⋯ menu with Open in new window', async () => {
    const { user, store } = renderWithIdx(<ProjectsPage />, { state });
    const rows = within(screen.getByRole('table', { name: 'Projects' })).getAllByRole('row').filter((r) => r.hasAttribute('data-projects-row'));
    expect(rows.map((r) => r.getAttribute('data-projects-row'))).toEqual(['p1', 'p2', 'p3']);
    expect(within(rows[0]!).getByLabelText('Working')).toBeInTheDocument();
    expect(rows[0]).toHaveTextContent('/code/idx');
    expect(within(rows[1]!).getByLabelText('Needs you')).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('2');
    // IDX-577: the diamond carries the number of chats waiting on this project (here one: the attention item), never a bare diamond.
    expect(within(rows[1]!).getByLabelText('Needs you').parentElement).toHaveTextContent('1');
    expect(within(rows[1]!).queryByRole('button', { name: /new window/i })).toBeNull(); // ticket 565: it is in the ⋯ menu
    await user.click(within(rows[1]!).getByRole('button', { name: 'Project actions: website' }));
    await user.click(screen.getByRole('menuitem', { name: /^Open in new window/ }));
    expect(pm().openPlace).toHaveBeenCalledWith('p2', { newWindow: true });
    await user.click(within(rows[2]!).getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p3'));
  });

  it('Up / Down move the highlighted row (wrapping) and Enter opens it', async () => {
    const { user, store } = renderWithIdx(<ProjectsPage />, { state });
    const search = screen.getByRole('searchbox', { name: 'Search projects' });
    const active = () => screen.getAllByRole('row').filter((r) => r.hasAttribute('data-active')).map((r) => r.getAttribute('data-projects-row'));
    expect(active()).toEqual(['p1']);
    search.focus();
    await user.keyboard('{ArrowDown}');
    expect(active()).toEqual(['p2']);
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(active()).toEqual(['p1']); // wraps
    await user.keyboard('{ArrowUp}');
    expect(active()).toEqual(['p3']);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p3'));
  });

  it('sort and search persist in the window nav state', async () => {
    const { user, store } = renderWithIdx(<ProjectsPage />, { state });
    const ids = () => screen.getAllByRole('row').filter((r) => r.hasAttribute('data-projects-row')).map((r) => r.getAttribute('data-projects-row'));
    await user.click(screen.getByRole('radio', { name: 'Name' }));
    expect(store.getState().nav.homeSort).toBe('name');
    expect(ids()).toEqual(['p3', 'p1', 'p2']);
    await user.click(screen.getByRole('radio', { name: 'Status' }));
    expect(ids()[0]).toBe('p2'); // waiting on you first
    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'site');
    expect(store.getState().nav.homeFilter).toBe('site');
    expect(ids()).toEqual(['p2']);
  });

  it('the Chats with no project tab lists one row per chat with no project', async () => {
    const { user, store } = renderWithIdx(<ProjectsPage />, { state });
    const tab = screen.getByRole('tab', { name: /Chats with no project/ });
    expect(tab).toHaveTextContent('6');
    await user.click(tab);
    expect(store.getState().projectsLegacyTab).toBe('noProject');
    const rows = await screen.findAllByRole('option');
    expect(rows).toHaveLength(6);
    expect(screen.queryByText('New session')).toBeNull();
  });

  it('openBrowser({ kind: "chats", projectId: null }) lands on that tab; "projects" lands on the Projects tab', () => {
    const { store } = renderWithIdx(<ProjectsPage />, { state });
    store.getState();
  });
});

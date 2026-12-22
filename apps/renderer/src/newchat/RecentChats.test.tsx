import { PROJECTS_PAGE } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useNewChatText } from '../store/newChatText';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { RecentChats } from './RecentChats';

const now = Date.now();
const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }), p2: makeProject({ id: 'p2', name: 'website', kind: 'repo' }) };
const chat = (id: string, projectId: string, title: string, agoMs: number, archived = false) =>
  makeSession({ id, projectId, title, titleSource: 'user', archived, lastEventAt: now - agoMs, lastActivityAt: now - agoMs });

describe('ticket 1259: New chat lists recent chats', () => {
  it('shows the five newest open chats, newest first, with project and age; archived chats stay out', async () => {
    const sessions = Object.fromEntries([
      chat('a', 'p1', 'Oldest', 9_000_000), chat('b', 'p2', 'Second', 2_000), chat('c', 'p1', 'Newest', 1_000),
      chat('d', 'p1', 'Third', 3_000), chat('e', 'p2', 'Fourth', 4_000), chat('x', 'p1', 'Archived', 10, true),
    ].map((s) => [s.id, s]));
    const { user, store } = renderWithIdx(<RecentChats />, { state: { projects, sessions } });
    const list = screen.getByRole('region', { name: PROJECTS_PAGE.recentHeading });
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-recent-chat]'));
    expect(rows).toHaveLength(PROJECTS_PAGE.recentMax);
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Newest'), expect.stringContaining('Second'), expect.stringContaining('Third'), expect.stringContaining('Fourth'), expect.stringContaining('Oldest')]);
    expect(rows[1]).toHaveAccessibleName(/website/);
    expect(list).not.toHaveTextContent('Archived');
    await user.click(rows[0]!);
    await waitFor(() => expect(store.getState().activeProjectId).toBe('p1'));
  });

  it('IDX-1711: each row shows its project, a closed one too; a click opens the chat and reopens the project as a tab', async () => {
    const sessions = Object.fromEntries([chat('c', 'p1', 'Newest', 1_000), chat('b', 'p2', 'Landing copy', 2_000)].map((s) => [s.id, s]));
    // Only idx is open as a tab; website was closed (e.g. after a restart).
    const { user, store } = renderWithIdx(<RecentChats />, { state: { projects, sessions, windowProjectIds: ['p1'] } });
    const row = screen.getByRole('button', { name: /Landing copy/ });
    expect(within(row).getByTestId('recent-chat-project')).toHaveTextContent('website');
    expect(within(screen.getByRole('button', { name: /Newest/ })).getByTestId('recent-chat-project')).toHaveTextContent('idx');
    await user.click(row);
    await waitFor(() => expect(store.getState().windowProjectIds).toContain('p2'));
    expect(store.getState().activeProjectId).toBe('p2');
  });

  it('steps aside while the person types (the matching-chat suggestions take that place)', () => {
    renderWithIdx(<RecentChats />, { state: { projects, sessions: { c: chat('c', 'p1', 'Newest', 1_000) } } });
    expect(screen.getByRole('region', { name: PROJECTS_PAGE.recentHeading })).toBeInTheDocument();
    act(() => useNewChatText.setState({ key: 'p1', text: 'fix the build', attachments: 0 }));
    expect(screen.queryByRole('region', { name: PROJECTS_PAGE.recentHeading })).toBeNull();
    act(() => useNewChatText.setState({ key: null, text: '', attachments: 0 }));
  });

  it('skips a first line that is only a path or starts with Directory', () => {
    const s = makeSession({ id: 'c', projectId: 'p1', title: 'Login', titleSource: 'user', lastEventAt: now, lastActivityAt: now, preview: 'Directory: /work/app\nShip the login fix.' });
    renderWithIdx(<RecentChats />, { state: { projects, sessions: { c: s } } });
    const row = screen.getByRole('button', { name: /Login/ });
    expect(row).toHaveTextContent('Ship the login fix.');
    expect(row).not.toHaveTextContent('Directory:');
    expect(row).not.toHaveTextContent('/work/app');
  });

  it('shows nothing when there are no chats yet', () => {
    renderWithIdx(<RecentChats />, { state: { projects, sessions: {} } });
    expect(screen.queryByRole('region', { name: PROJECTS_PAGE.recentHeading })).toBeNull();
  });

  it('ticket 1806: a failed chat\'s mark sits inside the title cell, so every row starts in the same column', () => {
    const f = makeSession({ id: 'f', projectId: 'p1', title: 'Broken', titleSource: 'user', status: 'error', lastError: 'boom', lastEventAt: now - 10, lastActivityAt: now - 10 });
    renderWithIdx(<RecentChats />, { state: { projects, sessions: { f, c: chat('c', 'p1', 'Fine', 1_000) } } });
    const row = screen.getByRole('button', { name: /Broken/ });
    const cell = row.querySelector('[data-recent-title]')!;
    expect(cell.querySelector('[data-recent-mark]')).not.toBeNull();
    expect(row.firstElementChild).toBe(cell);
  });
});

describe('ticket 1871: an archived chat leaves Recent at once', () => {
  it('skips a chat whose archive is still waiting on Undo', () => {
    const sessions = Object.fromEntries([chat('a', 'p1', 'Stays', 1_000), chat('b', 'p1', 'Going', 2_000)].map((s) => [s.id, s]));
    const { store } = renderWithIdx(<RecentChats />, { state: { projects, sessions } });
    expect(screen.getByRole('button', { name: /Going/ })).toBeInTheDocument();
    act(() => store.setState({ pendingArchive: { b: true } }));
    expect(screen.queryByRole('button', { name: /Going/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Stays/ })).toBeInTheDocument();
  });
});

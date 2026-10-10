import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CommandPalette } from './CommandPalette';

const state = {
  paletteOpen: true,
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', name: 'idx', lastOpenedAt: 2 }), p2: makeProject({ id: 'p2', name: 'blog', lastOpenedAt: 1 }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p2', title: 'Write launch post', status: 'working' }) },
};

it('opens with grouped results, filters, runs on Enter and closes', async () => {
  const { user, client, store } = renderWithIdx(<CommandPalette />, { state });
  expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
  const input = screen.getByRole('textbox', { name: 'Search projects, sessions and commands' });
  expect(screen.getByRole('group', { name: 'Projects' })).toBeInTheDocument();
  expect(screen.getAllByRole('option')[0]).toHaveTextContent('blog');
  await user.type(input, 'launch');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  await user.keyboard('{Enter}');
  expect(store.getState().activeSessionByProject.p2).toBe('s1');
  expect(client.calls.some((c) => c.method === 'project.open')).toBe(true);
  expect(store.getState().paletteOpen).toBe(false);
});
it('offers New chat (⌘N) and runs a quick start', async () => {
  const { user, client } = renderWithIdx(<CommandPalette />, { state });
  await user.type(screen.getByRole('textbox', { name: 'Search projects, sessions and commands' }), 'new chat');
  const option = screen.getAllByRole('option')[0]!;
  expect(option).toHaveTextContent('New chat');
  expect(option).toHaveTextContent('⌘N');
  await user.keyboard('{Enter}');
  expect(client.calls.some((c) => c.method === 'session.quickStart')).toBe(true);
});
it('shows an empty state', async () => {
  const { user } = renderWithIdx(<CommandPalette />, { state });
  await user.type(screen.getByRole('textbox', { name: 'Search projects, sessions and commands' }), 'qqqqqq');
  expect(screen.getByText('No matches')).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
});

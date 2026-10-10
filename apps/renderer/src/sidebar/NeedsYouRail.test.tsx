import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NeedsYouRail } from './NeedsYouRail';

it('shows a quiet empty state', () => {
  renderWithIdx(<NeedsYouRail />);
  expect(screen.getByRole('region', { name: 'Waiting on you' })).toHaveTextContent('Nothing is waiting on you');
});

it('lists attention across projects, urgent first, and jumps on click', async () => {
  const now = Date.now();
  const { user, store, client } = renderWithIdx(<NeedsYouRail />, {
    state: {
      activeProjectId: 'p1',
      projects: { p1: makeProject({ id: 'p1', name: 'idx' }), p2: makeProject({ id: 'p2', name: 'site' }) },
      sessions: { s2: makeSession({ id: 's2', projectId: 'p2', title: 'Deploy preview' }) },
      attention: [
        { ...makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'done', since: now - 60_000 }) },
        { ...makeAttention({ sessionId: 's2', projectId: 'p2', kind: 'permission', since: now - 5 * 60_000 }), summary: 'Run pnpm deploy?' },
      ],
    },
  });
  const rows = screen.getAllByRole('button');
  expect(rows[0]).toHaveTextContent('Run pnpm deploy?');
  expect(rows[0]).toHaveTextContent('site');
  expect(rows[0]).toHaveTextContent('5m');
  expect(screen.getByRole('img', { name: 'Permission request' })).toBeInTheDocument();
  await user.click(rows[0]!);
  expect(store.getState().activeProjectId).toBe('p2');
  expect(store.getState().activeSessionByProject.p2).toBe('s2');
  expect(client.calls.some((c) => c.method === 'project.open')).toBe(true);
});

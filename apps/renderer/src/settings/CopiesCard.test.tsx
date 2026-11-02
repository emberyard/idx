import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { CopiesCard } from './CopiesCard';

const C = WORKTREE_TASK.copy;

describe('ticket 804 reclaim', () => {
  it('shows the size, lists the folders, and deletes only after confirm', async () => {
    const client = createFakeHost({
      'worktree.copies': () => ({ copies: [{ sessionId: 's1', title: 'Old chat', branch: 'idx/s1', idle: true, bytes: 2048, paths: ['node_modules', 'dist'] }] }),
      'worktree.reclaim': () => ({ freed: 2048 }),
    });
    const { user } = renderWithIdx(<CopiesCard />, { client });
    expect(await screen.findByText(C.reclaimWould('2 KB'))).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'worktree.reclaim')).toBe(false);
    await user.click(screen.getByRole('button', { name: C.reclaim }));
    expect(screen.getByText('node_modules')).toBeInTheDocument();
    expect(screen.getByText('dist')).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'worktree.reclaim')).toBe(false);
    await user.click(screen.getByRole('button', { name: C.reclaimConfirm }));
    expect(client.calls).toContainEqual({ method: 'worktree.reclaim', params: { id: 's1', paths: ['node_modules', 'dist'] } });
    expect(await screen.findByText(C.reclaimFreed('2 KB'))).toBeInTheDocument();
  });

  it('a copy used recently has no reclaim button', async () => {
    const client = createFakeHost({
      'worktree.copies': () => ({ copies: [{ sessionId: 's1', title: 'Today', branch: 'idx/s1', idle: false, bytes: 100, paths: ['node_modules'] }] }),
    });
    renderWithIdx(<CopiesCard />, { client });
    expect(await screen.findByText(C.copiesRecent)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: C.reclaim })).toBeNull();
  });
});

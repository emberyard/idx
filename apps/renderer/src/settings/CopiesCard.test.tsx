import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WORKTREE_TASK, byteText } from '@idx/protocol/config-worktree';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { ChatCopies } from './CopiesCard';

const C = WORKTREE_TASK.copy;
const K = WORKTREE_TASK.keep;

describe('ticket 804 reclaim', () => {
  it('shows the size, lists the folders, and deletes only after confirm', async () => {
    const client = createFakeHost({
      'worktree.copies': () => ({ copies: [{ sessionId: 's1', title: 'Old chat', branch: 'idx/s1', idle: true, bytes: 2048, paths: ['node_modules', 'dist'] }] }),
      'worktree.reclaim': () => ({ freed: 2048 }),
    });
    const { user } = renderWithIdx(<ChatCopies />, { client });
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
    renderWithIdx(<ChatCopies />, { client });
    expect(await screen.findByText(C.copiesRecent)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: C.reclaim })).toBeNull();
  });

  it('shows the copy size and age, removes only after confirm, and saves how long copies are kept', async () => {
    const usedAt = Date.now() - 3 * 24 * 60 * 60 * 1000;
    const client = createFakeHost({
      'worktree.copies': () => ({
        keepDays: 14,
        copies: [
          { sessionId: 's1', title: 'Old chat', branch: 'idx/s1', idle: false, bytes: 0, paths: [], totalBytes: 4096, usedAt },
          { sessionId: 's2', title: 'New chat', branch: 'idx/s2', idle: false, bytes: 0, paths: [], totalBytes: 10, usedAt: 0 },
        ],
      }),
      'worktree.remove': () => ({ undoId: 'u', branch: 'idx/s1' }),
      'worktree.keepSet': (p) => ({ days: p.days }),
    });
    const { user } = renderWithIdx(<ChatCopies />, { client });
    expect(await screen.findByText(byteText(4096))).toBeInTheDocument();
    expect(document.querySelector('[data-copy-age="s1"]')).toHaveTextContent('3d');
    expect(document.querySelector('[data-copy-age="s2"]')).toHaveTextContent(K.ageUnused);
    await user.click(document.querySelector('[data-copy-remove="s1"]')!);
    expect(client.calls.some((c) => c.method === 'worktree.remove')).toBe(false);
    await user.click(document.querySelector('[data-copy-remove-go]')!);
    expect(client.calls).toContainEqual({ method: 'worktree.remove', params: { id: 's1' } });
    const days = screen.getByRole('spinbutton', { name: K.label });
    await user.clear(days);
    await user.type(days, '7');
    days.blur();
    expect(client.calls).toContainEqual({ method: 'worktree.keepSet', params: { days: 7 } });
  });
});

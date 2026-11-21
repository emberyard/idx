import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { CopyChoice } from './CopyChoice';
import { pendingCopyChoice } from './copyChoiceMemory';

const C = WORKTREE_TASK.choice;

describe('where a new chat works', () => {
  it('starts from the saved choice and remembers a switch to the project folder', async () => {
    const client = createFakeHost({
      'worktree.choiceGet': () => ({ mode: 'copy' as const }),
      'worktree.choiceSet': (p) => ({ mode: p.mode }),
    });
    const { user } = renderWithIdx(<CopyChoice projectId="p1" />, { client });
    expect(await screen.findByRole('radio', { name: C.copy })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: C.folder }));
    expect(client.calls).toContainEqual({ method: 'worktree.choiceSet', params: { projectId: 'p1', mode: 'folder' } });
    expect(pendingCopyChoice('p1')).toBe('folder');
  });

  it('an empty answer leaves the choice hidden', async () => {
    const client = createFakeHost({ 'worktree.choiceGet': () => undefined as never });
    renderWithIdx(<CopyChoice projectId="p-empty" />, { client });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'worktree.choiceGet')).toBe(true));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('radio', { name: C.copy })).toBeNull();
    expect(pendingCopyChoice('p-empty')).toBeUndefined();
  });
});

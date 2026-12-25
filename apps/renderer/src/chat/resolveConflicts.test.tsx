import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useConflictPrompt, usePutConflictPrompt } from './branchBadge';

const prompt = 'These files have merge conflicts:\n\n- a.ts (1 conflict marker)\n\nResolve, keep both intents, run tests.';
const badge = { sessionId: 's1', branch: 'idx/s1', worktree: true, dirty: true, ahead: null, behind: null, copy: true };

/** The same two hooks the chat menu's Resolve row uses. */
function Resolve() {
  const found = useConflictPrompt('s1');
  const put = usePutConflictPrompt('s1');
  return found ? <button type="button" onClick={() => put(found)}>{WORKTREE_TASK.copy.resolveWith('Claude')}</button> : null;
}

describe('ticket 804 resolve fills the box', () => {
  it('a copy with conflicts writes the prompt and does not send', async () => {
    const client = createFakeHost({
      'branch.badges': () => ({ badges: [badge] }),
      'worktree.conflicts': () => ({ files: [{ path: 'a.ts', markers: 1 }], prompt }),
    });
    const { user, store } = renderWithIdx(<Resolve />, { client });
    await screen.findByRole('button', { name: WORKTREE_TASK.copy.resolveWith('Claude') });
    await user.click(screen.getByRole('button', { name: WORKTREE_TASK.copy.resolveWith('Claude') }));
    expect(store.getState().composerPut).toMatchObject({ key: 's1', text: prompt });
    expect(client.calls.some((c) => c.method === 'session.send')).toBe(false);
  });

  it('a merge that arrives while the copy stays dirty shows Resolve on the next poll', async () => {
    let files: Array<{ path: string; markers: number }> = [];
    const client = createFakeHost({
      'branch.badges': () => ({ badges: [badge] }),
      'worktree.conflicts': () => ({ files, prompt: files.length > 0 ? prompt : '' }),
    });
    renderWithIdx(<Resolve />, { client });
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'worktree.conflicts').length).toBeGreaterThan(0));
    files = [{ path: 'a.ts', markers: 1 }];
    expect(await screen.findByRole('button', { name: WORKTREE_TASK.copy.resolveWith('Claude') }, { timeout: 7000 })).toBeTruthy();
  }, 12_000);

  it('a copy with no conflicts shows no button', async () => {
    const client = createFakeHost({
      'branch.badges': () => ({ badges: [{ ...badge, dirty: false }] }),
      'worktree.conflicts': () => ({ files: [], prompt: '' }),
    });
    renderWithIdx(<Resolve />, { client });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'worktree.conflicts')).toBe(true));
    expect(screen.queryByRole('button', { name: /Resolve with/ })).toBeNull();
  });
});

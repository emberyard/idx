import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WORKTREE_TASK } from '@idx/protocol/config-worktree';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { CopyInclude } from './CopyInclude';

const S = WORKTREE_TASK.seed;

describe('files a copy brings in', () => {
  it('opens the saved list and writes it back', async () => {
    const client = createFakeHost({
      'worktree.includeGet': () => ({ text: '.env\n', saved: false, patterns: ['.env'] }),
      'worktree.includeSet': (p) => ({ text: p.text, patterns: ['.env.local'] }),
    });
    const { user } = renderWithIdx(<CopyInclude projectId="p1" />, { client });
    await user.click(screen.getByRole('button', { name: S.includeEdit }));
    const box = await screen.findByRole('textbox', { name: S.includeTitle });
    expect(box).toHaveValue('.env\n');
    await user.clear(box);
    await user.type(box, '.env.local');
    await user.click(screen.getByRole('button', { name: S.includeSave }));
    expect(client.calls).toContainEqual({ method: 'worktree.includeSet', params: { projectId: 'p1', text: '.env.local' } });
  });
});

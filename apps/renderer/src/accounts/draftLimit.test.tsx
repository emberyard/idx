import { screen } from '@testing-library/react';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DraftLimit } from './LimitReached';
import { useAccountMeta } from './meta';

/** ticket 1953: New chat on a used-up account offers the one with room, and moves only when pressed. */
const main = makeProfile({ id: 'main', label: 'Main', kind: 'claude-subscription' });
const spare = makeProfile({ id: 'spare', label: 'Spare', kind: 'claude-subscription' });
const window_ = (percent: number) => ({ accountId: 'x', updatedAt: Date.now(), windows: [{ id: 'five_hour', percent, resetsAt: Date.now() + 3_600_000, at: Date.now(), ...(percent >= 100 ? { status: 'rejected' } : {}) }] });

describe('the used-up account line of New chat', () => {
  it('says so, offers the other account, and switches only on the press', async () => {
    act(() => useAccountMeta.setState({ usage: { main: window_(100), spare: window_(10) } } as never));
    const { user, store } = renderWithIdx(<DraftLimit />, { state: { profiles: [main, spare], draft: { model: null, mode: 'ask', profileId: 'main' } } as never });
    expect(screen.getByTestId('draft-limit')).toHaveTextContent('Main');
    expect(store.getState().draft.profileId).toBe('main');
    await user.click(screen.getByRole('button', { name: CALM_SCREEN.slot.useAccount('Spare') }));
    expect(store.getState().draft.profileId).toBe('spare');
  });
});

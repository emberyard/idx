import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AGY_CHAT } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { AgyBusinessToggle } from './Accounts';

describe('ticket 70 in Accounts: the business Antigravity sign-in is declared on a Gemini account', () => {
  it('off by default; checking it sets IDX_AGY_ACCOUNT=business on that account', async () => {
    const gemini = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default', env: {} });
    const client = createFakeHost({ 'profile.setEnv': () => gemini });
    const onChanged = vi.fn();
    const { user } = renderWithIdx(<AgyBusinessToggle account={gemini} onChanged={onChanged} />, { client });
    const box = screen.getByRole('checkbox', { name: AGY_CHAT.copy.businessToggle });
    expect(box).not.toBeChecked();
    await user.click(box);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(client.calls.find((c) => c.method === 'profile.setEnv')?.params).toEqual({ profileId: 'gemini', name: AGY_CHAT.accountEnv, value: AGY_CHAT.businessValue });
  });

  it('on when the account already declares it; unchecking clears it', async () => {
    const gemini = makeProfile({ id: 'g2', label: 'Work Google', provider: 'gemini', kind: 'gemini-google', env: { [AGY_CHAT.accountEnv]: '••••' } });
    const client = createFakeHost({ 'profile.setEnv': () => gemini });
    const { user } = renderWithIdx(<AgyBusinessToggle account={gemini} onChanged={() => undefined} />, { client });
    const box = screen.getByRole('checkbox', { name: AGY_CHAT.copy.businessToggle });
    expect(box).toBeChecked();
    await user.click(box);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'profile.setEnv')?.params).toEqual({ profileId: 'g2', name: AGY_CHAT.accountEnv, value: null }));
  });
});

describe('ticket 70 toggle: a quick second click is not lost', () => {
  it('on then off before the profile refresh lands sends business, then null', async () => {
    const gemini = makeProfile({ id: 'g3', label: 'Google', provider: 'gemini', kind: 'gemini-google', env: {} });
    const client = createFakeHost({ 'profile.setEnv': () => gemini });
    const { user } = renderWithIdx(<AgyBusinessToggle account={gemini} onChanged={() => undefined} />, { client });
    const box = screen.getByRole('checkbox', { name: AGY_CHAT.copy.businessToggle });
    await user.click(box);
    expect(box).toBeChecked();
    await user.click(box);
    expect(box).not.toBeChecked();
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'profile.setEnv').map((c) => (c.params as { value: string | null }).value)).toEqual([AGY_CHAT.businessValue, null]));
  });
});

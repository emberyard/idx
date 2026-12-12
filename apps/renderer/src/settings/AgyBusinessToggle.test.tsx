import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AGY_CHAT } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { isAntigravity } from '../store/profiles';
import { AgyBusinessToggle, AgyPersonalChatToggle } from './Accounts';

describe('ticket 70 in Accounts: the business Antigravity sign-in is declared on a Gemini account', () => {
  it('off by default; checking it sets IDX_AGY_ACCOUNT=business on that account', async () => {
    const gemini = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default', env: {} });
    const client = createFakeHost({ 'profile.setEnv': () => gemini });
    const onChanged = vi.fn();
    const { user } = renderWithIdx(<AgyBusinessToggle account={gemini} onChanged={onChanged} />, { client });
    const box = screen.getByRole('switch', { name: AGY_CHAT.copy.businessToggle });
    expect(box).not.toBeChecked();
    await user.click(box);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(client.calls.find((c) => c.method === 'profile.setEnv')?.params).toEqual({ profileId: 'gemini', name: AGY_CHAT.accountEnv, value: AGY_CHAT.businessValue });
  });

  it('on when the account already declares it; unchecking clears it', async () => {
    const gemini = makeProfile({ id: 'g2', label: 'Work Google', provider: 'gemini', kind: 'gemini-google', env: { [AGY_CHAT.accountEnv]: '••••' } });
    const client = createFakeHost({ 'profile.setEnv': () => gemini });
    const { user } = renderWithIdx(<AgyBusinessToggle account={gemini} onChanged={() => undefined} />, { client });
    const box = screen.getByRole('switch', { name: AGY_CHAT.copy.businessToggle });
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
    const box = screen.getByRole('switch', { name: AGY_CHAT.copy.businessToggle });
    await user.click(box);
    expect(box).toBeChecked();
    await user.click(box);
    expect(box).not.toBeChecked();
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'profile.setEnv').map((c) => (c.params as { value: string | null }).value)).toEqual([AGY_CHAT.businessValue, null]));
  });
});

describe('IDX-1705: a personal Antigravity account uses the chat view by default and can switch it off', () => {
  it('on by default; turning it off stores the explicit Off marker', async () => {
    const acc = makeProfile({ id: 'a1', label: 'Personal agy', provider: 'gemini', kind: 'antigravity-google', env: {} });
    const client = createFakeHost({ 'profile.setEnv': () => acc });
    const { user } = renderWithIdx(<AgyPersonalChatToggle account={acc} onChanged={() => undefined} />, { client });
    const box = screen.getByRole('switch', { name: AGY_CHAT.copy.personalChatToggle });
    expect(box).toBeChecked();
    expect(screen.getByText(/Google permits this/)).toBeInTheDocument();
    await user.click(box);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'profile.setEnv')?.params).toEqual({ profileId: 'a1', name: AGY_CHAT.personalChatOffEnv, value: AGY_CHAT.personalChatOffValue }));
  });

  it('a stored Off reads Off, and turning the switch on clears the marker', async () => {
    const acc = makeProfile({ id: 'a2', label: 'Personal agy', provider: 'gemini', kind: 'antigravity-google', env: { [AGY_CHAT.personalChatOffEnv]: '••••' } });
    const client = createFakeHost({ 'profile.setEnv': () => acc });
    const { user } = renderWithIdx(<AgyPersonalChatToggle account={acc} onChanged={() => undefined} />, { client });
    const box = screen.getByRole('switch', { name: 'Use Antigravity in the chat view' });
    expect(box).not.toBeChecked();
    await user.click(box);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'profile.setEnv')?.params).toEqual({ profileId: 'a2', name: AGY_CHAT.personalChatOffEnv, value: null }));
  });

  it('an Antigravity account is a terminal account only with a stored Off (business always chats)', () => {
    const base = { kind: 'antigravity-google', provider: 'gemini' } as const;
    expect(isAntigravity({ ...base, env: {} })).toBe(false);
    expect(isAntigravity({ ...base, env: { [AGY_CHAT.personalChatOffEnv]: '••••' } })).toBe(true);
    expect(isAntigravity({ ...base, env: { [AGY_CHAT.accountEnv]: '••••', [AGY_CHAT.personalChatOffEnv]: '••••' } })).toBe(false);
    expect(isAntigravity({ kind: 'gemini-google', provider: 'gemini', env: {} })).toBe(false);
  });
});

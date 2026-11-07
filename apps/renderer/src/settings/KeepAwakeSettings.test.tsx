import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { KEEP_AWAKE } from '#config';
import type { HostSettings } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { SettingsView } from './SettingsView';

describe('IDX-699: Settings > General > Keep the Mac awake while chats work', () => {
  const setup = (initial: Partial<HostSettings> = {}) => {
    let saved: Partial<HostSettings> = initial;
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 14, ...saved }),
      'settings.set': (p) => { saved = { ...saved, ...p }; return { sandboxCleanupDays: 14, ...saved }; },
    });
    return { ...renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'general' } }), client };
  };

  it('defaults to "On power adapter only", says a manual sleep and the lid still sleep the Mac, and lists the three choices', async () => {
    const { user } = setup();
    await user.click(document.querySelector<HTMLButtonElement>('[data-advanced-toggle="general"]')!);
    const trigger = await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: On power adapter only` });
    expect(screen.getByText(/closing a MacBook lid, still sleep it/)).toBeInTheDocument();
    expect(document.querySelector('[data-action="reset-keep-awake"]')).toBeNull();
    await user.click(trigger);
    expect(screen.getAllByRole('menuitemcheckbox').map((e) => e.textContent)).toEqual(['Always', 'On power adapter only', 'Never']);
  });

  it('picking Always saves keepAwake; Reset appears enabled and puts the default back', async () => {
    const { user, client } = setup();
    await user.click(document.querySelector<HTMLButtonElement>('[data-advanced-toggle="general"]')!);
    await user.click(await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: On power adapter only` }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Always' }));
    expect(client.calls).toContainEqual({ method: 'settings.set', params: { keepAwake: 'always' } });
    expect(await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: Always` })).toBeInTheDocument();
    const reset = document.querySelector('[data-action="reset-keep-awake"]') as HTMLButtonElement;
    expect(reset).not.toBeDisabled();
    await user.click(reset);
    expect(client.calls).toContainEqual({ method: 'settings.set', params: { keepAwake: 'ac' } });
    expect(await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: On power adapter only` })).toBeInTheDocument();
    expect(document.querySelector('[data-action="reset-keep-awake"]')).toBeNull();
  });

  it('shows a saved Never', async () => {
    const { user } = setup({ keepAwake: 'never' });
    await user.click(document.querySelector<HTMLButtonElement>('[data-advanced-toggle="general"]')!);
    expect(await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: Never` })).toBeInTheDocument();
  });
});

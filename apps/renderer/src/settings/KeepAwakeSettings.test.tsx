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
      'settings.set': (p: Partial<HostSettings>) => { saved = { ...saved, ...p }; return { sandboxCleanupDays: 14, ...saved }; },
      'settings.reset': (p: { keys: string[] }) => { for (const k of p.keys) delete (saved as Record<string, unknown>)[k]; return { sandboxCleanupDays: 14, ...saved }; },
    } as never);
    return { ...renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'general' } }), client };
  };

  it('defaults to "On power adapter only", says a manual sleep and the lid still sleep the Mac, and lists the three choices', async () => {
    const { user } = setup();
    const trigger = await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: On power adapter only` });
    expect(screen.getByText(/A closed lid or a manual sleep still sleeps the Mac/)).toBeInTheDocument();
    expect(document.querySelector('[data-setting-key="keepAwake"] [data-changed-dot]')).toBeNull();
    await user.click(trigger);
    expect(screen.getAllByRole('menuitemcheckbox').map((e) => e.textContent)).toEqual(['Always', 'On power adapter only', 'Never']);
  });

  it('picking Always saves keepAwake; the row shows a dot and its reset puts the default back', async () => {
    const { user, client } = setup();
    await user.click(await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: On power adapter only` }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Always' }));
    expect(client.calls).toContainEqual({ method: 'settings.set', params: { keepAwake: 'always' } });
    expect(await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: Always` })).toBeInTheDocument();
    expect(document.querySelector('[data-setting-key="keepAwake"] [data-changed-dot]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: `Reset to default: ${KEEP_AWAKE.copy.label}` }));
    expect(client.calls).toContainEqual({ method: 'settings.reset', params: { keys: ['keepAwake'] } });
    expect(await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: On power adapter only` })).toBeInTheDocument();
    expect(document.querySelector('[data-setting-key="keepAwake"] [data-changed-dot]')).toBeNull();
  });

  it('shows a saved Never', async () => {
    const { user } = setup({ keepAwake: 'never' });
    expect(await screen.findByRole('button', { name: `${KEEP_AWAKE.copy.label}: Never` })).toBeInTheDocument();
  });
});

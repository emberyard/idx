import { loadShellSettings, useShellSettings } from './shellMode';
import { useEffect } from 'react';
import { create } from 'zustand';
import { useClient } from '../store/context';
import type { HostClient } from '../host/rpc';
import { useCatchUp } from '../store/resync';

/** Ticket 359: vim keys in the message box. Absent on the host means off. */
export const useVimSettings = create<{ enabled: boolean; loaded: boolean }>(() => ({ enabled: false, loaded: false }));

let saves = 0;

/** Loads once per window, from the app shell. The message box itself does not call the host (its tests count every call). */
export function VimSettingsLoad(): null {
  const client = useClient();
  useEffect(() => { void loadVimSettings(client); }, [client]);
  // ticket 1876: the composer's host settings (Vim keys, `!` shell mode), read again after a reconnect.
  useCatchUp('composer-settings', async () => {
    await loadVimSettings(client);
    if (useShellSettings.getState().loaded) await loadShellSettings(client);
  });
  return null;
}

export async function loadVimSettings(client: HostClient): Promise<void> {
  const mine = saves;
  try {
    const s = await client.call('settings.get', {});
    if (mine !== saves) return;
    useVimSettings.setState({ enabled: s.composerVim === true, loaded: true });
  } catch { /* stays off */ }
}

export async function saveVimSettings(client: HostClient, composerVim: boolean): Promise<boolean> {
  const before = useVimSettings.getState().enabled;
  saves += 1;
  useVimSettings.setState({ enabled: composerVim });
  try {
    await client.call('settings.set', { composerVim });
    return true;
  } catch {
    useVimSettings.setState({ enabled: before });
    return false;
  }
}

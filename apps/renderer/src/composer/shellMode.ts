import { create } from 'zustand';
import type { HostClient } from '../host/rpc';

/**
 * ticket 357: `!` shell mode in the message box. A draft that is in shell mode is saved as `!` + the command (the mode is the leading
 * character, exactly as typed): nothing else in the box can start with `!`, because typing or pasting one on an empty box
 * enters the mode and takes it out of the text.
 */
export const SHELL_PREFIX = '!';

export interface BoxContent { shell: boolean; text: string }

export const encodeBox = (shell: boolean, text: string): string => (shell ? `${SHELL_PREFIX}${text}` : text);
export const decodeBox = (raw: string): BoxContent => (raw.startsWith(SHELL_PREFIX) ? { shell: true, text: raw.slice(SHELL_PREFIX.length) } : { shell: false, text: raw });

/** The two host settings of the feature, kept for every composer of the window. Absent = on (the host default). */
export const useShellSettings = create<{ enabled: boolean; explained: boolean; loaded: boolean }>(() => ({ enabled: true, explained: false, loaded: false }));

/** Counts saves: an answer to a read that started before a save is stale (the person changed it meanwhile) and is dropped. */
let saves = 0;

export async function loadShellSettings(client: HostClient): Promise<void> {
  const mine = saves;
  try {
    const s = await client.call('settings.get', {});
    if (mine !== saves) return;
    useShellSettings.setState({ enabled: s.shellMode !== false, explained: s.shellModeExplained === true, loaded: true });
  } catch { /* the host default stays: on, not yet explained */ }
}

/** Saves one or both settings; the store follows at once and goes back if the host refuses. Resolves false then. */
export async function saveShellSettings(client: HostClient, patch: { shellMode?: boolean; shellModeExplained?: boolean }): Promise<boolean> {
  const before = useShellSettings.getState();
  saves += 1;
  useShellSettings.setState({
    ...(patch.shellMode !== undefined ? { enabled: patch.shellMode } : {}),
    ...(patch.shellModeExplained !== undefined ? { explained: patch.shellModeExplained } : {}),
  });
  try {
    await client.call('settings.set', patch);
    return true;
  } catch {
    useShellSettings.setState({ enabled: before.enabled, explained: before.explained });
    return false;
  }
}

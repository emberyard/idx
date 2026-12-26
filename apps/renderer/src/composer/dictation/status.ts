import { DICTATION } from '@idx/protocol/config-voice';
import type { VoiceStatus } from '@idx/protocol/schemas';
import { useEffect, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import type { HostClient } from '../../host/rpc';
import type { DictationState } from './controller';
import { useCatchUp } from '../../store/resync';

/**
 * What the Mac would turn speech into text with right now (for the mic's tooltip). Read when a mic is first pointed at, again after a
 * dictation and when the window comes back to the front (at most every 30 s); a host without the service leaves it null (the tooltip then names no engine).
 */
let cached: { client: HostClient; status: VoiceStatus | null; at: number } | null = null;
const subs = new Set<() => void>();

export function refreshVoiceStatus(client: HostClient, force = false): void {
  if (!force && cached?.client === client && Date.now() - cached.at < DICTATION.statusFreshMs) return;
  cached = { client, status: cached?.client === client ? cached.status : null, at: Date.now() };
  client.call('voice.status', {}).then((r) => {
    if (cached?.client !== client) return;
    cached = { client, status: r && typeof r === 'object' && 'ready' in r ? r : null, at: Date.now() };
    for (const f of subs) f();
  }, () => undefined);
}

/** `wanted`: read only once the person points at or focuses a mic (a box that is never used never asks the Mac anything). */
export function useVoiceStatus(client: HostClient, wanted: boolean): VoiceStatus | null {
  useEffect(() => {
    if (!wanted) return;
    refreshVoiceStatus(client);
    const onFocus = () => refreshVoiceStatus(client);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [client, wanted]);
  useCatchUp('voice-status', () => { if (wanted) refreshVoiceStatus(client, true); });
  return useSyncExternalStore(
    (f) => { subs.add(f); return () => { subs.delete(f); }; },
    () => (cached?.client === client ? cached.status : null),
  );
}

/** The screen lab paints each state without a microphone: when set, every mic shows this state and does nothing. */
export const useDictationPreview = create<{ state: DictationState | null }>(() => ({ state: null }));

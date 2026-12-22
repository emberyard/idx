import { DEFAULT_TRUST_LEVEL, SAFETY_PREFS, trustLevelMode } from '#config';
import type { SafetyPrefsSnapshot } from '@idx/protocol/schemas';
import { create } from 'zustand';
import type { HostClient } from '../host/rpc';
import { toast } from '../ui/Toast';
import { registerSource } from './resync';
import { cautiousSafety, clearLegacySafety, readLegacySafety, setSafetySink, usePrefs } from '../theme/prefs';

/**
 * ticket 412 (audit S6): the host database holds the safety prefs; this is the renderer's side. `loading` and `unreachable`
 * show the most careful values (never what localStorage once said); `ready` shows the host's. A change is applied here at
 * once and sent key by key; when the host refuses, the answer is re-read, so the screen never shows a level the host does not have.
 */
export type SafetyState = 'loading' | 'ready' | 'unreachable';
export const useSafetyState = create<{ state: SafetyState }>(() => ({ state: 'loading' }));

/** The host's answer in this window's pref names (`defaultMode` null = never chosen: the app default). */
function apply(snap: SafetyPrefsSnapshot): void {
  usePrefs.setState({
    trustByProject: snap.trustByProject, bypassConfirmed: snap.bypassConfirmed,
    alwaysBypass: snap.alwaysBypass, alwaysBypassIntroduced: snap.alwaysBypassIntroduced,
    defaultMode: snap.defaultMode ?? trustLevelMode(DEFAULT_TRUST_LEVEL),
  });
  useSafetyState.setState({ state: 'ready' });
}

let toldUnreachable = false;
function unreachable(): void {
  usePrefs.setState(cautiousSafety());
  useSafetyState.setState({ state: 'unreachable' });
  if (!toldUnreachable) { toldUnreachable = true; toast({ title: SAFETY_PREFS.copy.unreachable, tone: 'warning' }); }
}

let flight: Promise<void> | null = null;

/** The first answer: import an older build's localStorage values once, then adopt the host's. One shared flight, so two callers are one import. */
function load(client: Pick<HostClient, 'call'>): Promise<void> {
  if (flight) return flight;
  const run = (async () => {
    try {
      let snap = await client.call('safety.get', {});
      if (!snap.imported) {
        snap = await client.call('safety.import', readLegacySafety());
        clearLegacySafety();
      } else clearLegacySafety();
      toldUnreachable = false;
      apply(snap);
    } catch {
      unreachable();
    } finally {
      flight = null;
    }
  })();
  flight = run;
  return run;
}

/**
 * Connects this window to the host's safety prefs. Resolves (never rejects) once the first answer is in or failed, so boot
 * can wait for it before it picks a new chat's mode. Follows `safety.changed` from every window and re-reads after a reconnect.
 */
export function startSafetyFeed(client: Pick<HostClient, 'call' | 'on'>): { ready: Promise<void>; off: () => void } {
  const ready = load(client);
  setSafetySink((patch) => {
    client.call('safety.set', patch).then(apply).catch(() => {
      toast({ title: SAFETY_PREFS.copy.saveFailed, tone: 'error' });
      void load(client);
    });
  });
  const offs = [
    client.on('safety.changed', apply),
    registerSource('safety-prefs', async () => {
      await load(client);
      if (useSafetyState.getState().state === 'unreachable') throw new Error('safety prefs unreachable');
    }),
  ];
  return { ready, off: () => { offs.forEach((o) => o()); setSafetySink(null); } };
}

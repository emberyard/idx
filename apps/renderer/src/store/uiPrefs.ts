import { registerSource } from './resync';
import { UI_HOST_PREFS, UI_HOST_PREF_KEYS, UI_PREFS_IMPORTED_KEY } from '@idx/protocol/config-control';
import type { HostSettings } from '@idx/protocol/schemas';
import type { HostClient } from '../host/rpc';
import { adoptUiHost, setUiHostSink, usePrefs, type Prefs } from '../theme/prefs';

/**
 * ticket 1747 (phase 1a): the host owns the sidebar prefs (`UI_HOST_PREFS`), the same move ticket 412 made for the safety prefs. This is the
 * window's side: the first answer (a one-time import of what this window kept in local storage, then the host's values), a change made here
 * sent as one `settings.set`, and `settings.changed` from any window or from a chat's tool taken live. Local storage stays as the first-paint
 * copy and as a mirror an older build can still read, so the screen never waits for the host.
 */
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The host's values in this window's pref names; a key the host holds nothing for reads as the pref's own default. */
export function uiPrefsFrom(settings: Partial<HostSettings>): Partial<Prefs> {
  const out: Record<string, unknown> = {};
  for (const k of UI_HOST_PREF_KEYS) {
    const row = UI_HOST_PREFS[k];
    const v = (settings as Record<string, unknown>)[row.host];
    out[k] = v === undefined ? row.empty : v;
  }
  return out as Partial<Prefs>;
}

/** What this window holds that differs from the default and that the host holds nothing for: the one-time import. */
export function uiPrefsToImport(local: Prefs, settings: Partial<HostSettings>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of UI_HOST_PREF_KEYS) {
    const row = UI_HOST_PREFS[k];
    if ((settings as Record<string, unknown>)[row.host] === undefined && !same(local[k], row.empty)) out[row.host] = local[k];
  }
  return out;
}

function apply(settings: Partial<HostSettings>): void {
  const want = uiPrefsFrom(settings);
  const cur = usePrefs.getState();
  const diff: Record<string, unknown> = {};
  for (const k of UI_HOST_PREF_KEYS) if (!same(want[k], cur[k])) diff[k] = want[k];
  if (Object.keys(diff).length > 0) adoptUiHost(diff as Partial<Prefs>);
}

let flight: Promise<void> | null = null;
let failed = false;

function load(client: Pick<HostClient, 'call'>): Promise<void> {
  if (flight) return flight;
  const run = (async () => {
    try {
      let settings = await client.call('settings.get', {});
      if (settings[UI_PREFS_IMPORTED_KEY as keyof HostSettings] !== true) {
        const handed = await client.call('settings.set', { ...uiPrefsToImport(usePrefs.getState(), settings), [UI_PREFS_IMPORTED_KEY]: true } as Partial<HostSettings>);
        if (handed && typeof handed === 'object') settings = handed;
      }
      apply(settings);
      failed = false;
    } catch { failed = true; /* the host is not there (yet): the local copy stays what the window shows */ } finally { flight = null; }
  })();
  flight = run;
  return run;
}

/** Connects this window to the host's sidebar prefs. Resolves (never rejects) once the first answer is in or failed. Returns `off`. */
export function startUiPrefsFeed(client: Pick<HostClient, 'call' | 'on'>): { ready: Promise<void>; off: () => void } {
  const ready = load(client);
  setUiHostSink((patch) => {
    client.call('settings.set', patch as Partial<HostSettings>).catch(() => { void load(client); });
  });
  const hostKeys = new Set<string>(UI_HOST_PREF_KEYS.map((k) => UI_HOST_PREFS[k].host));
  const offs = [
    client.on('settings.changed', (ev) => {
      if (ev.keys.some((k) => hostKeys.has(k))) apply(ev.settings);
    }),
    registerSource('sidebar-prefs', async () => {
      await load(client);
      if (failed) throw new Error('settings unreachable');
    }),
  ];
  return { ready, off: () => { offs.forEach((o) => o()); setUiHostSink(null); } };
}

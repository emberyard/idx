import { CONTROL_SETTINGS } from '@idx/protocol/config-control';
import { SPEND_ALERTS } from '@idx/protocol/config-spend';
import { OPEN_PLACE, SETTING_HOMES, SETTINGS_NAV, SIDEBAR_ITEMS, TUNING } from '#config';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { HostSettings } from '../../host/rpc';
import { useClient } from '../../store/context';
import { DEFAULT_PREFS, type Prefs, usePrefs } from '../../theme/prefs';
import { type ThemePreference, useTheme } from '../../theme/theme';
import { toast } from '../../ui';

/**
 * ticket 1165: one value, one default, one reset, for any key that has a home (`SETTING_HOMES`). Rows read through here so a moved host row never
 * draws a stale value: the host's settings load once per page (`HostSettingsProvider`) and a host control is disabled until they have.
 */
export interface HomeValue<T> {
  /** What the control shows (the UI's own words, after `read`). */
  value: T;
  /** What the control shows at the default. */
  default: T;
  changed: boolean;
  /** false while the host's settings have not arrived (a prefs key is always ready). */
  ready: boolean;
  set(v: T): void;
  /** Back to the default. Shows a "Reset <label> · Undo" toast unless `quiet`. */
  reset(opts?: { quiet?: boolean }): void;
}

/** How a stored value reads in the control and goes back to storage, when they differ (null = on, null = Monochrome...). `default` is in the control's terms. */
export interface Encoding<T> { read(raw: unknown): T; write(v: T): unknown; default: T }

/** Written together with another key, and put back with it. */
const COMPANIONS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  chatSurface: { chatSurfaceChosen: true },
  showProjectTabs: { projectTabsChosen: true },
};

interface HostState { status: 'loading' | 'ready' | 'error'; data: HostSettings | null; patch(p: Partial<HostSettings>): Promise<boolean>; reset(keys: Array<keyof HostSettings>): Promise<boolean> }
const HostCtx = createContext<HostState | null>(null);

function useHostLoad(enabled: boolean): HostState {
  const client = useClient();
  const [data, setData] = useState<HostSettings | null>(null);
  const [status, setStatus] = useState<HostState['status']>('loading');
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    client.call('settings.get', {}).then((h) => { if (live) { setData(h ?? {} as HostSettings); setStatus('ready'); } }, () => { if (live) setStatus('error'); });
    return () => { live = false; };
  }, [client, enabled]);
  const patch = useCallback(async (p: Partial<HostSettings>) => {
    try { setData(await client.call('settings.set', p)); return true; } catch (e) {
      toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' });
      return false;
    }
  }, [client]);
  const reset = useCallback(async (keys: Array<keyof HostSettings>) => {
    try { setData(await client.call('settings.reset', { keys })); return true; } catch (e) {
      toast({ title: "Setting wasn't reset", description: e instanceof Error ? e.message : String(e), tone: 'error' });
      return false;
    }
  }, [client]);
  return useMemo(() => ({ status, data, patch, reset }), [status, data, patch, reset]);
}

/** One `settings.get` for everything under it (a Settings page mounts one). Rows outside one load their own. */
export function HostSettingsProvider({ children }: { children: ReactNode }) {
  const state = useHostLoad(true);
  return <HostCtx.Provider value={state}>{children}</HostCtx.Provider>;
}
function useHostState(): HostState {
  const shared = useContext(HostCtx);
  const own = useHostLoad(shared === null);
  return shared ?? own;
}

type Store = 'theme' | 'prefs' | 'host';
interface Slot { store: Store; parent: string; child: string | null; defaultRaw: unknown }

/** Where a key lives and what its default is, read from the config tables the app already uses (never a copy). */
export function slotOf(key: string): Slot {
  if (key === 'theme') return { store: 'theme', parent: 'theme', child: null, defaultRaw: 'system' };
  const dot = key.indexOf('.');
  if (dot > 0) {
    const parent = key.slice(0, dot);
    const child = key.slice(dot + 1);
    if (parent === 'tuning') return { store: 'prefs', parent, child, defaultRaw: TUNING.rows.find((r) => r.id === child)?.default };
    if (parent === 'sidebarItems') return { store: 'prefs', parent, child, defaultRaw: SIDEBAR_ITEMS.find((i) => i.id === child)?.default };
    if (parent === 'openPins') return { store: 'prefs', parent, child, defaultRaw: (OPEN_PLACE.home as Record<string, unknown>)[child] };
    if (parent === 'grokStart') return { store: 'prefs', parent, child, defaultRaw: null };
    if (parent === 'spendAlerts') return { store: 'host', parent, child, defaultRaw: (SPEND_ALERTS.defaults as Record<string, unknown>)[child] };
    if (parent === 'emailSenders') return { store: 'host', parent, child, defaultRaw: '' };
    return { store: 'prefs', parent, child, defaultRaw: undefined };
  }
  if (Object.hasOwn(DEFAULT_PREFS, key)) return { store: 'prefs', parent: key, child: null, defaultRaw: (DEFAULT_PREFS as unknown as Record<string, unknown>)[key] };
  const row = CONTROL_SETTINGS[key];
  return { store: 'host', parent: key, child: null, defaultRaw: row ? row.default : undefined };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The value of one key with a home. `enc` maps a stored value to the control's words and back (a switch whose stored `null` means On; a Monochrome / Company
 * colours pair stored as null / true). Without it the control shows the stored value, or the default while nothing is stored.
 */
export function useHomeValue<T = unknown>(key: string, enc?: Encoding<T>): HomeValue<T> {
  const slot = useMemo(() => slotOf(key), [key]);
  const prefs = usePrefs();
  const theme = useTheme((t) => t.preference);
  const setTheme = useTheme((t) => t.setPreference);
  const host = useHostState();
  const label = SETTING_HOMES[key]?.kind === 'setting' ? SETTING_HOMES[key].label : key;

  const stored: unknown = slot.store === 'theme' ? theme
    : slot.store === 'prefs' ? (slot.child === null ? (prefs as unknown as Record<string, unknown>)[slot.parent] : ((prefs as unknown as Record<string, Record<string, unknown> | null>)[slot.parent] ?? {})[slot.child])
    : slot.child === null ? (host.data as Record<string, unknown> | null)?.[slot.parent] : ((host.data as Record<string, Record<string, unknown> | undefined> | null)?.[slot.parent] ?? {})[slot.child];
  const defaultRaw = slot.defaultRaw;
  const read = (raw: unknown): T => (enc ? enc.read(raw) : ((raw === undefined ? defaultRaw : raw) as T));
  const value = read(stored);
  const dflt: T = enc ? enc.default : (defaultRaw as T);
  const changed = !same(value, dflt);
  const ready = slot.store !== 'host' || host.status === 'ready';

  const writeRaw = useCallback((raw: unknown, quiet = false): void => {
    if (slot.store === 'theme') { setTheme(raw as ThemePreference); return; }
    if (slot.store === 'prefs') {
      const patch: Record<string, unknown> = {};
      if (slot.child === null) { patch[slot.parent] = raw; for (const [k, v] of Object.entries(COMPANIONS[slot.parent] ?? {})) patch[k] = quiet ? DEFAULT_PREFS[k as keyof Prefs] : v; }
      else {
        const cur = { ...(((usePrefs.getState() as unknown as Record<string, Record<string, unknown> | null>)[slot.parent]) ?? {}) };
        // A tuned or sidebar value equal to its default is not kept (the parsers drop it too), so "changed" is just "present".
        if (raw === undefined || raw === null || same(raw, slot.defaultRaw)) delete cur[slot.child]; else cur[slot.child] = raw;
        patch[slot.parent] = cur;
      }
      usePrefs.getState().update(patch as Partial<Prefs>);
      return;
    }
    const nested = slot.child !== null;
    const base = (nested ? { ...(((host.data as Record<string, Record<string, unknown> | undefined> | null)?.[slot.parent]) ?? {}) } : null);
    if (base && slot.child !== null) { if (raw === undefined || raw === '') delete base[slot.child]; else base[slot.child] = raw; }
    void host.patch({ [slot.parent]: nested ? base : raw } as Partial<HostSettings>);
  }, [slot, setTheme, host]);

  const hostRef = useRef(host);
  hostRef.current = host;
  const set = useCallback((v: T): void => { writeRaw(enc ? enc.write(v) : v); }, [writeRaw, enc]);
  const reset = useCallback((o?: { quiet?: boolean }): void => {
    const before = stored;
    const comp = COMPANIONS[slot.parent];
    if (slot.store === 'host' && slot.child === null) void hostRef.current.reset([slot.parent as keyof HostSettings]);
    else writeRaw(enc ? enc.write(enc.default) : slot.defaultRaw, true);
    void comp;
    if (o?.quiet) return;
    toast({ title: SETTINGS_NAV.copy.resetDone(label), durationMs: SETTINGS_NAV.undoMs, action: { label: SETTINGS_NAV.copy.undo, onClick: () => writeRaw(before) } });
  }, [stored, slot, writeRaw, enc, label]);
  return { value, default: dflt, changed, ready, set, reset };
}

/** The page's host settings, for a row that needs more than one key (a group of switches). */
export function useHostSettings(): { ready: boolean; data: HostSettings | null; patch: HostState['patch']; reset: HostState['reset'] } {
  const h = useHostState();
  return { ready: h.status === 'ready', data: h.data, patch: h.patch, reset: h.reset };
}

/** Encodings of the stored `null` / `false` pairs, named once. */
export const NULL_IS_ON: Encoding<boolean> = { read: (raw) => raw !== false, write: (v) => (v ? null : false), default: true };

import { useEffect, useMemo, useState } from 'react';
import type { HostSettings } from '../host/rpc';
import { preload } from '../host/preload';
import { useActions, useClient } from '../store/context';
import { useLabsStore } from '../store/labs';
import { usePrefs } from '../theme/prefs';
import { useTheme } from '../theme/theme';
import { lookById, lookForHome, useSettingsLook } from './look';
import { labEntries, searchSettings, settingEntries, type SettingEntry, whereOf } from './settingsIndex';
import { useSettingReveal } from './reveal';
import { useCatchUp } from '../store/resync';

export interface SettingResult { entry: SettingEntry; score: number; where: string; value: string | null }

/**
 * ticket 935: the settings that match `query` (⌘K and the Settings search box share it), each with where it lives and its current
 * value. The host's settings are asked for once while `active` (a value that depends on them is left out until they arrive).
 */
export function useSettingSearch(query: string, limit: number, active: boolean): SettingResult[] {
  const client = useClient();
  const prefs = usePrefs();
  const theme = useTheme((t) => t.preference);
  const labs = useLabsStore((s) => s.snapshot);
  const [host, setHost] = useState<HostSettings | null>(null);
  const wanted = active && query.trim().length > 0;
  useEffect(() => {
    if (!wanted || host) return;
    let live = true;
    client.call('settings.get', {}).then((h) => { if (live) setHost(h ?? null); }, () => undefined);
    return () => { live = false; };
  }, [client, wanted, host]);
  useCatchUp('setting-search', () => setHost(null));
  const entries = useMemo(() => [...settingEntries(), ...labEntries(labs?.features ?? [])], [labs]);
  return useMemo(() => {
    if (!wanted) return [];
    const ctx = { prefs, theme, host, windowId: preload().windowId };
    return searchSettings(entries, query, limit).map(({ entry, score }) => {
      let value: string | null = null;
      try { value = entry.value?.(ctx) ?? null; } catch { value = null; }
      return { entry, score, where: whereOf(entry), value };
    });
  }, [wanted, entries, query, limit, prefs, theme, host]);
}

/** Opens the entry's page and shows it there (fold opened, scrolled to, ringed). A place result opens Activity or Projects instead. */
export function useOpenSetting(): (e: SettingEntry) => void {
  const actions = useActions();
  return (e) => {
    if (e.place) {
      const r = e.place.route;
      if (r.view === 'activity') actions.openActivity(r.region);
      else if (r.view === 'chats') actions.openAllChats(null, r.filter);
      else if (r.view === 'projects') actions.openProjects(r.tab);
      return;
    }
    const id = e.lens ?? lookForHome(e.page, e.section);
    useSettingsLook.getState().set(id);
    useSettingReveal.getState().show(e);
    actions.openSettings(lookById(id).section);
  };
}

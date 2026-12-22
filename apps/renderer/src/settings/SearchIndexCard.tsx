import { SEARCH } from '#config';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SearchIndexStatus } from '../host/rpc';
import { useClient } from '../store/context';
import { Switch, toast } from '../ui';
import { SettingRow } from './row';
import { useCatchUp } from '../store/resync';

const C = SEARCH.copy;

/** What the index is doing, in words (shared by the Settings row and its tests). */
export function searchIndexLine(s: SearchIndexStatus | null): string {
  if (!s) return C.settingShort;
  if (s.state === 'off') return C.off;
  if (s.state === 'building') return C.building(s.indexed, s.total);
  return C.ready(s.indexed);
}

/**
 * ticket 700, Settings ▸ Data ▸ Search: the switch for the chat-text search index (default on) with its state as the help line. The Rebuild button moved to
 * Diagnostics ▸ Rebuild indexes (ticket 1165).
 */
export function SearchIndexRow() {
  const client = useClient();
  const [status, setStatus] = useState<SearchIndexStatus | null>(null);
  const [busy, setBusy] = useState(false);
  /** A toggle invalidates a status poll that started before it, so the poll cannot turn the switch back on. */
  const epoch = useRef(0);
  const fail = (title: string) => (err: unknown) => { toast({ title, description: err instanceof Error ? err.message : String(err), tone: 'error' }); };
  const refresh = useCallback(() => {
    const mine = epoch.current;
    return client.call('search.status', {}).then((s) => { if (mine === epoch.current) setStatus(s); }, () => undefined);
  }, [client]);
  useEffect(() => { void refresh(); }, [refresh]);
  useCatchUp('search-index', refresh);
  // While the first fill (or a rebuild) runs, the line follows it.
  useEffect(() => {
    if (status?.state !== 'building') return;
    const t = setInterval(() => { void refresh(); }, SEARCH.index.statusPollMs);
    return () => clearInterval(t);
  }, [status?.state, refresh]);
  const set = (enabled: boolean): void => {
    setBusy(true);
    const mine = ++epoch.current;
    void client.call('search.setEnabled', { enabled }).then(
      (s) => { if (mine === epoch.current) setStatus(s); },
      fail("Setting wasn't saved"),
    ).finally(() => { if (mine === epoch.current) setBusy(false); });
  };
  const on = status?.enabled ?? true;
  return (
    <SettingRow label={C.settingLabel} help={searchIndexLine(status)} more={C.settingHint} changed={!on} defaultLabel="On" onReset={() => set(true)} disabled={!status || busy} onActivate={() => set(!on)}>
      <Switch aria-label={C.settingLabel} data-testid="search-index-switch" checked={on} disabled={!status || busy} onChange={(e) => set(e.target.checked)} />
    </SettingRow>
  );
}

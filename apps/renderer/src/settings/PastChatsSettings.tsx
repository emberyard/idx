import { RECALL } from '#config';
import { useCallback, useEffect, useState } from 'react';
import type { HostSettings, RecallStatus } from '../host/rpc';
import { useClient } from '../store/context';
import { Button, Switch, toast } from '../ui';
import { Card, Row } from './parts';

const C = RECALL.copy;
type Key = 'recallIndex' | 'recallTools';
const DEFAULTS: Record<Key, boolean> = { recallIndex: RECALL.defaults.index, recallTools: RECALL.defaults.tools };

/** The index's state in words: off, reading, or how many chats and how big. */
export function pastChatsLine(s: RecallStatus | null): string {
  if (!s) return C.settingIndexHelp;
  if (s.state === 'off') return C.settingIndexHelp;
  if (s.state === 'building') return C.building;
  const bad = s.unreadable.map((u) => C.unreadable(u.cli)).join(' · ');
  return [C.status(s.chats, s.bytes), bad].filter(Boolean).join(' · ');
}

function useSetting(key: Key): { value: boolean | null; set: (v: boolean | undefined) => Promise<void> } {
  const client = useClient();
  const [value, setValue] = useState<boolean | null>(null);
  useEffect(() => { let live = true; client.call('settings.get', {}).then((s: HostSettings) => { if (live) setValue(s[key] ?? DEFAULTS[key]); }, () => undefined); return () => { live = false; }; }, [client, key]);
  const set = async (v: boolean | undefined): Promise<void> => {
    // Reset to default writes the default itself (an absent value reads as the default too).
    if (v === undefined) v = DEFAULTS[key];
    try { const s = await client.call('settings.set', { [key]: v } as Partial<HostSettings>); setValue(s[key] ?? DEFAULTS[key]); } catch (err) {
      toast({ title: "Setting wasn't saved", description: err instanceof Error ? err.message : String(err), tone: 'error' });
    }
  };
  return { value, set };
}

/** ticket 920, Settings ▸ Data: the past-chats index (default on), its state, Rebuild, and Reset to default. Off removes the index file. */
export function PastChatsIndexCard() {
  const client = useClient();
  const { value, set } = useSetting('recallIndex');
  const [status, setStatus] = useState<RecallStatus | null>(null);
  const refresh = useCallback(() => client.call('recall.status', {}).then(setStatus, () => undefined), [client]);
  useEffect(() => { void refresh(); }, [refresh, value]);
  return (
    <Card>
      <Row label={C.settingIndex} description={C.settingIndexHelp} compact>
        <Switch aria-label={C.settingIndex} data-testid="past-chats-switch" checked={value ?? DEFAULTS.recallIndex} disabled={value === null}
          onChange={(e) => { void set(e.target.checked).then(() => (e.target.checked ? client.call('recall.rebuild', {}).then(setStatus, () => undefined) : refresh())); }} />
      </Row>
      <Row label={C.paletteGroup} description={pastChatsLine(status)} compact>
        <div className="flex gap-2">
          {value !== null && value !== DEFAULTS.recallIndex ? <Button size="sm" variant="ghost" onClick={() => { void set(undefined).then(refresh); }}>{C.reset}</Button> : null}
          <Button size="sm" variant="outline" data-testid="past-chats-rebuild" disabled={!status?.enabled || status.state === 'building'}
            onClick={() => { void client.call('recall.rebuild', {}).then(setStatus, () => undefined); }}>{C.rebuild}</Button>
        </div>
      </Row>
    </Card>
  );
}

/** ticket 920, Settings ▸ Connections: whether chats get the two read-only past-chat tools (default on), with Reset to default. */
export function PastChatsToolsCard() {
  const { value, set } = useSetting('recallTools');
  return (
    <Card>
      <Row label={C.settingTools} description={C.settingToolsHelp} compact>
        <div className="flex items-center gap-2">
          {value !== null && value !== DEFAULTS.recallTools ? <Button size="sm" variant="ghost" onClick={() => { void set(undefined); }}>{C.reset}</Button> : null}
          <Switch aria-label={C.settingTools} data-testid="past-chats-tools-switch" checked={value ?? DEFAULTS.recallTools} disabled={value === null} onChange={(e) => { void set(e.target.checked); }} />
        </div>
      </Row>
    </Card>
  );
}

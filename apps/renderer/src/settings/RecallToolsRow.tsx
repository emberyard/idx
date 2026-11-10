import { RECALL } from '#config';
import { useEffect, useState } from 'react';
import type { HostSettings } from '../host/rpc';
import { useClient } from '../store/context';
import { Button, Switch, toast } from '../ui';
import { Card, Row } from './parts';

const C = RECALL.copy;
type Key = 'recallIndex' | 'recallTools';
const DEFAULTS: Record<Key, boolean> = { recallIndex: RECALL.defaults.index, recallTools: RECALL.defaults.tools };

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

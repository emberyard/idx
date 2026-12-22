import { RECALL } from '#config';
import { useCallback, useEffect, useState } from 'react';
import type { RecallStatus } from '../host/rpc';
import { useClient } from '../store/context';
import { SwitchRow, useHomeValue } from './row';
import { useCatchUp } from '../store/resync';

const C = RECALL.copy;

/** The index's state in words: off, reading, or how many chats and how big. */
export function pastChatsLine(s: RecallStatus | null): string {
  if (!s) return C.settingIndexShort;
  if (s.state === 'off') return C.settingIndexShort;
  if (s.state === 'building') return C.building;
  const bad = (s.unreadable ?? []).map((u) => C.unreadable(u.cli)).join(' · ');
  return [C.status(s.chats), bad].filter(Boolean).join(' · ');
}

/**
 * ticket 920, Settings ▸ Data ▸ Search: the past-chats index (default on) and its state. Off removes the index file; On reads the other CLIs' saved chats at once.
 * The Rebuild button moved to Diagnostics ▸ Rebuild indexes (ticket 1165).
 */
export function PastChatsIndexRow() {
  const client = useClient();
  const home = useHomeValue<boolean>('recallIndex');
  const [status, setStatus] = useState<RecallStatus | null>(null);
  const refresh = useCallback(() => client.call('recall.status', {}).then(setStatus, () => undefined), [client]);
  useEffect(() => { void refresh(); }, [refresh, home.value]);
  useCatchUp('recall-index', refresh);
  const model = { ...home, set: (v: boolean) => { home.set(v); if (v) void client.call('recall.rebuild', {}).then(setStatus, () => undefined); } };
  return <SwitchRow k="recallIndex" label={C.settingIndex} help={pastChatsLine(status)} more={C.settingIndexHelp} model={model} testId="past-chats-switch" />;
}

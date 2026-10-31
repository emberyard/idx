import { SPEND_ALERTS, resolveSpendLimits, type SpendSetting } from '@idx/protocol/config-spend';
import { useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Segmented, toast } from '../ui';
import { PrefRow } from './BrowserSettings';
import { Row } from './parts';

const amount = (v: string): boolean => /^\d+(\.\d{1,2})?$/.test(v.trim()) && Number(v) <= SPEND_ALERTS.maxUsd;

/** Settings ▸ Usage ▸ Spend alerts (ticket 747 P5): day, month and chat dollar lines and the month-limit action, each with its default and Reset. */
export function SpendSettings() {
  const C = SPEND_ALERTS.copy;
  const client = useClient();
  const lab = useLab(SPEND_ALERTS.labId);
  const settings = useAsync(() => client.call('settings.get', {}), [client]);
  const [saved, setSaved] = useState<SpendSetting | undefined>(undefined);
  const stored: SpendSetting = saved ?? settings.data?.spendAlerts ?? {};
  const limits = resolveSpendLimits(stored);
  if (lab.state === 'off') return null;
  const save = async (next: SpendSetting) => {
    const clean: SpendSetting = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined));
    try { await client.call('settings.set', { spendAlerts: clean }); setSaved(clean); } catch (e) { toast({ title: "Setting wasn't saved", description: errorMessage(e), tone: 'error' }); }
  };
  const field = (key: 'dayUsd' | 'monthUsd' | 'chatUsd', label: string, help: string) => (
    <PrefRow label={label} help={help} value={stored[key] === undefined ? null : String(stored[key])} placeholder={String(SPEND_ALERTS.defaults[key])}
      invalid={C.invalid(SPEND_ALERTS.maxUsd)} resetLabel={C.reset} check={amount}
      onCommit={(v) => void save({ ...stored, [key]: v === '' ? undefined : Number(v) })} onReset={() => void save({ ...stored, [key]: undefined })} />
  );
  return (
    <div data-spend-settings>
      <Row label={C.settingsTitle} description={C.settingsNote}><span /></Row>
      {field('dayUsd', C.day, '')}
      {field('monthUsd', C.month, '')}
      {field('chatUsd', C.chat, C.chatHelp)}
      <Row label={C.action} description={C.actionHelp}>
        <div className="flex items-center gap-2">
          <Button size="xs" variant="outline" disabled={stored.atMonthLimit === undefined} onClick={() => void save({ ...stored, atMonthLimit: undefined })}>{C.reset}</Button>
          <Segmented label={C.action} value={limits.atMonthLimit} onValueChange={(v) => void save({ ...stored, atMonthLimit: v })}
            options={SPEND_ALERTS.actions.map((v) => ({ value: v, label: C.actionOptions[v] }))} />
        </div>
      </Row>
    </div>
  );
}

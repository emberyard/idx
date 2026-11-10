import { SETTING_HOMES } from '#config';
import { type ReactNode } from 'react';
import { Switch } from '../ui';
import { SettingRow, type SettingRowProps, useHomeValue } from './row';

/**
 * A switch whose reset would make the app ask less (Ask before every Run, Ask before skipping a CLI's trust question). The changed dot shows, but there is no reset
 * icon: the switch itself is the way back, so a trust setting is never loosened by a stray click in the reset slot (spec section 8).
 */
export function DotSwitchRow({ k, more, attrs }: { k: string; more?: ReactNode; attrs?: SettingRowProps['attrs'] }) {
  const m = useHomeValue<boolean>(k);
  return (
    <SettingRow k={k} more={more} attrs={attrs} changed={m.changed} defaultLabel={m.default ? 'On' : 'Off'} disabled={!m.ready} onActivate={() => m.set(!m.value)}>
      <SwitchControl k={k} value={Boolean(m.value)} ready={m.ready} onChange={(v) => m.set(v)} />
    </SettingRow>
  );
}

function SwitchControl({ k, value, ready, onChange }: { k: string; value: boolean; ready: boolean; onChange(v: boolean): void }) {
  return <Switch aria-label={labelOf(k)} checked={value} disabled={!ready} onChange={(e) => onChange(e.target.checked)} />;
}

const labelOf = (k: string): string => { const h = SETTING_HOMES[k]; return h?.kind === 'setting' ? h.label : k; };

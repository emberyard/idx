import type { ReactNode } from 'react';
import { SETTING_HOMES } from '#config';
import { Switch } from '../ui';
import { SettingRow } from './row';

/**
 * ticket 1165 (L2): a switch row for a home key whose value and write the page already owns (a group the host resolves, a master that also needs a
 * refresh, a switch with its own test id). It is `SwitchRow` with the model handed in and room for the switch's own attributes. Label and help come
 * from the key's home; `legacyHelp` replaces the help line when a row says more (the warning on "Act for me").
 */
export function KeySwitchRow({ k, checked, disabled, onChange, legacyHelp, switchProps, changed, defaultLabel, onReset, before }: {
  k: string;
  checked: boolean;
  disabled?: boolean | undefined;
  onChange(v: boolean): void;
  /** A reserved slot so this switch lines up with rows that have a menu. */
  before?: ReactNode;
  legacyHelp?: ReactNode;
  /** The switch's own data attributes (test ids and the like). */
  switchProps?: Record<`data-${string}`, string | boolean>;
  changed?: boolean | undefined;
  defaultLabel?: string | undefined;
  onReset?: (() => void) | undefined;
}) {
  const h = SETTING_HOMES[k];
  const label = h?.kind === 'setting' ? h.label : k;
  return (
    <SettingRow k={k} {...(legacyHelp ? { legacyHelp } : {})} changed={changed ?? false} defaultLabel={defaultLabel ?? ''} {...(onReset ? { onReset } : {})} disabled={disabled} onActivate={() => onChange(!checked)}>
      {before}
      <Switch {...switchProps} aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </SettingRow>
  );
}

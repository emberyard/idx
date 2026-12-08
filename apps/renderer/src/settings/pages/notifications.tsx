import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import { ATTENTION } from '#config';
import { ChevronDown } from 'lucide-react';
import { EmailRows } from '../EmailRows';
import { WatchFailingRow, WatchStuckRow } from '../ObserverSettings';
import { SpendDayMonthRows, SpendLimitRows } from '../SpendSettings';
import { Button, DropdownMenu } from '../../ui';
import { AdvancedFold, OpenListRow, Section, Sections, SettingRow, SwitchRow, useHomeValue, type Encoding } from '../row';
import { advancedCount } from './count';

const QUIET: Encoding<string> = {
  read: (raw) => (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 23 ? String(raw) : 'off'),
  write: (v) => (v === 'off' ? null : Number(v)),
  default: 'off',
};
const KIND_KEYS = ['notifyKindApproval', 'notifyKindQuestion', 'notifyKindFailure', 'notifyKindLimit', 'notifyKindWorker'] as const;
const HOURS = [
  { value: 'off', label: ATTENTION_INBOX.copy.quietOff },
  ...Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: ATTENTION_INBOX.copy.hourLabel(h) })),
];

/** ticket 1680: quiet hours are one row: from and to, two choices side by side. Each keeps its own stored key (`notifyQuietStart`, `notifyQuietEnd`). */
function QuietHoursRow({ disabled }: { disabled: boolean }) {
  const start = useHomeValue<string>('notifyQuietStart', QUIET);
  const end = useHomeValue<string>('notifyQuietEnd', QUIET);
  const label = 'Quiet hours';
  const pick = (name: string, m: typeof start) => (
    <DropdownMenu label={`${label} ${name}`} align="end"
      entries={HOURS.map((o) => ({ kind: 'item' as const, id: o.value, label: o.label, checked: o.value === m.value, onSelect: () => { if (o.value !== m.value) m.set(o.value); } }))}
      trigger={(p) => (
        <Button {...p} variant="secondary" size="sm" disabled={disabled || !m.ready} aria-label={`${label} ${name}: ${HOURS.find((o) => o.value === m.value)?.label ?? ''}`} className="w-24 justify-between">
          <span className="min-w-0 truncate">{HOURS.find((o) => o.value === m.value)?.label ?? ''}</span><ChevronDown />
        </Button>
      )} />
  );
  return (
    <SettingRow k="notifyQuietStart" label={label} help="Banners stay quiet between these hours." changed={start.changed || end.changed} defaultLabel="Off" disabled={disabled}
      onReset={() => { start.reset(); end.reset(); }}>
      <span data-setting-key="notifyQuietEnd" className="flex items-center gap-2">
        {pick('from', start)}<span className="type-meta text-muted-foreground">to</span>{pick('to', end)}
      </span>
    </SettingRow>
  );
}

/**
 * Notifications (ticket 1165; ticket 1680: seven rows, the rest in Advanced): Notify when a chat needs me · finishes · Sound · Quiet hours · Quiet chats · Daily and monthly spend limit,
 * then Advanced: What notifies · Failing chats · Per-chat limit and what happens at the monthly limit · Email. Phone alerts are on Phone only.
 */
export function Notifications() {
  const C = ATTENTION.copy;
  const attention = useHomeValue<boolean>('notifyAttention');
  const off = !attention.ready || !attention.value;
  return (
    <Sections>
      <Section name="On this Mac" heading={false}>
        <SwitchRow k="notifyAttention" more={C.settingHelp} />
        <SwitchRow k="notifyFinished" disabled={off} more={C.finishedHelp} />
        <SwitchRow k="notifySound" disabled={off} more={C.soundHelp} />
        <QuietHoursRow disabled={off} />
        <WatchStuckRow />
        <SpendDayMonthRows />
      </Section>
      <AdvancedFold count={advancedCount('notifications')}>
        <Section name="What notifies">
          <OpenListRow name="notify-kinds" label="What notifies" help="Approvals, questions, failures, limits and workers waiting." keys={KIND_KEYS}>
            {KIND_KEYS.map((k) => <SwitchRow key={k} k={k} disabled={off} />)}
          </OpenListRow>
        </Section>
        <Section name="Watch alerts"><WatchFailingRow /></Section>
        <Section name="Spend alerts"><SpendLimitRows /></Section>
        <Section name="Email">
          <EmailRows />
          <SwitchRow k="emailIncludeSaid" testId="email-include-said" />
        </Section>
      </AdvancedFold>
    </Sections>
  );
}

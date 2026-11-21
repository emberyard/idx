import { ATTENTION_INBOX } from '@idx/protocol/config-attention-inbox';
import { ATTENTION } from '#config';
import { EmailRows, EmailSendingRows } from '../EmailRows';
import { ObserverSettings } from '../ObserverSettings';
import { PhoneAlertRows } from '../PhoneAlerts';
import { SpendRows } from '../SpendSettings';
import { AdvancedFold, Section, Sections, SelectRow, SwitchRow, useHomeValue, type Encoding } from '../row';
import { advancedCount } from './count';

const QUIET: Encoding<string> = {
  read: (raw) => (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 23 ? String(raw) : 'off'),
  write: (v) => (v === 'off' ? null : Number(v)),
  default: 'off',
};
const HOURS = [
  { value: 'off', label: ATTENTION_INBOX.copy.quietOff },
  ...Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: ATTENTION_INBOX.copy.hourLabel(h) })),
];

/**
 * Notifications (ticket 1165, L1): On this Mac · Watch alerts · Spend alerts · Email · Phone alerts, then one closed Advanced fold: Email sending.
 * Every alert the app can send, and where it goes, in one place.
 */
export function Notifications() {
  const C = ATTENTION.copy;
  const attention = useHomeValue<boolean>('notifyAttention');
  const off = !attention.ready || !attention.value;
  return (
    <Sections>
      <Section name="On this Mac">
        <SwitchRow k="notifyAttention" more={C.settingHelp} />
        <SwitchRow k="notifyFinished" disabled={off} more={C.finishedHelp} />
        <SwitchRow k="notifySound" disabled={off} more={C.soundHelp} />
        <SwitchRow k="notifyKindApproval" disabled={off} />
        <SwitchRow k="notifyKindQuestion" disabled={off} />
        <SwitchRow k="notifyKindFailure" disabled={off} />
        <SwitchRow k="notifyKindLimit" disabled={off} />
        <SwitchRow k="notifyKindWorker" disabled={off} />
        <SelectRow<string> k="notifyQuietStart" enc={QUIET} options={HOURS} disabled={off} />
        <SelectRow<string> k="notifyQuietEnd" enc={QUIET} options={HOURS} disabled={off} />
      </Section>
      <Section name="Watch alerts"><ObserverSettings /></Section>
      <Section name="Spend alerts"><SpendRows /></Section>
      <Section name="Email"><EmailRows /></Section>
      <Section name="Phone alerts"><PhoneAlertRows /></Section>
      <AdvancedFold count={advancedCount('notifications')}>
        <Section name="Email sending"><EmailSendingRows /></Section>
      </AdvancedFold>
    </Sections>
  );
}

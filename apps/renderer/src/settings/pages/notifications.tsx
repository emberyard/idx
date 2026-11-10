import { ATTENTION } from '#config';
import { EmailRows, EmailSendingRows } from '../EmailRows';
import { ObserverSettings } from '../ObserverSettings';
import { PhoneAlertRows } from '../PhoneAlerts';
import { SpendRows } from '../SpendSettings';
import { AdvancedFold, Section, Sections, SwitchRow, useHomeValue } from '../row';
import { advancedCount } from './count';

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

import { ObserverSettings } from '../ObserverSettings';
import { Section, Sections } from '../row';
import { EmailRows } from '../EmailRows';
import { NotifyRows } from './legacyRows';

/**
 * Notifications (ticket 1165, L0): On this Mac · Watch alerts · Email, with today's rows. Spend alerts and Phone alerts arrive with lane L1 (the phone's alert rows are
 * still on the Phone page until then).
 */
export function Notifications() {
  return (
    <Sections>
      <Section name="On this Mac"><NotifyRows /></Section>
      <Section name="Watch alerts"><ObserverSettings only={['stuck', 'loop']} /></Section>
      <Section name="Email" bare><EmailRows /></Section>
    </Sections>
  );
}

import { PhoneSettings } from '../PhoneSettings';
import { Section, Sections } from '../row';
import { PhoneAccessDefaultRow } from './legacyRows';

/** Phone (ticket 1165, L0): today's page, plus "Phone access for new chats" (it was on General). Lane L2 merges pairing into Phone access; lane L1 moves the alerts. */
export function Phone() {
  return (
    <Sections>
      <PhoneSettings />
      <Section name="New chats"><PhoneAccessDefaultRow /></Section>
    </Sections>
  );
}

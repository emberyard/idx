import { DataPrivacy } from '../DataPrivacy';
import { Section, Sections } from '../row';
import { SandboxCleanup, TidyEmptyChats } from './legacyRows';

/** Data (ticket 1165, L0): today's page, plus Archive rules (the two clean-up rows that were on General). Lane L1 converts the rows and adds Recorded activity. */
export function Data() {
  return (
    <Sections>
      <DataPrivacy />
      <Section name="Archive rules"><SandboxCleanup /><TidyEmptyChats /></Section>
    </Sections>
  );
}

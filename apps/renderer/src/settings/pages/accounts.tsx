import { Accounts as AccountsList } from '../Accounts';
import { ClaudeCodePath } from '../ClaudeCodePath';
import { DshSettings } from '../DshSettings';
import { GeminiCliPath } from '../GeminiCliPath';
import { GrokCliPath, GrokClaudeSetupRow, GrokStartRows } from '../GrokCliPath';
import { KimiSettingsRows } from '../KimiSettings';
import { OpenCodeSettingsRows } from '../OpenCodeSettings';
import { Section, Sections } from '../row';
import { CliMemoryReset } from './legacyRows';

/**
 * Accounts & CLIs (ticket 1165, L0): where each CLI is found (it was on General), then the accounts. Lane L2 turns this into one card per CLI with its accounts
 * inside, "Detect all", and "Forget remembered choices…" in each card's menu (the row below is that action until then). Usage is on Activity now.
 */
export function Accounts() {
  return (
    <Sections>
      <Section name="CLIs">
        <ClaudeCodePath />
        <GeminiCliPath />
        <GrokCliPath />
        <GrokClaudeSetupRow />
        <GrokStartRows />
        <KimiSettingsRows />
        <OpenCodeSettingsRows />
        <DshSettings />
        <CliMemoryReset />
      </Section>
      <AccountsList />
    </Sections>
  );
}

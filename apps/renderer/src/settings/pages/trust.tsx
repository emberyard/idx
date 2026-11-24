import { AGENT_FEATURES, MODE_MENU } from '#config';
import { useClaudeDefaults } from '../../store/claudeDefaults';
import { ApprovalRows } from '../ApprovalSettings';
import { BypassKinds } from '../BypassKinds';
import { FilesChanged } from '../OtherFiles';
import { AutomationGuardRow } from '../Permissions';
import { RunShellSettings } from '../RunShellSettings';
import { AdvancedFold, Section, Sections, SettingRow, SwitchRow } from '../row';
import { AllowRules, TrustLevelRow } from '../TrustSettings';

/**
 * Trust (ticket 1165): New chats start in · When I'm away · Bypass (11 kinds in three groups by severity) · Shell commands · Always allowed · Files changed ·
 * Agents on this Mac. Wave 4 changes how the rows are laid out and grouped, never what they do: no default, stored value or write changed. The email rows are on
 * Notifications and Mac permissions on Diagnostics. ticket 1406: Advanced holds what left the mode menu (Auto and Don't ask, the Claude allow-rules line).
 */
export function Trust() {
  const allowRules = useClaudeDefaults((d) => d.defaults?.allowRuleCount ?? 0);
  return (
    <Sections>
      <Section name="New chats start in" heading={false}><TrustLevelRow /></Section>
      <ApprovalRows />
      <BypassKinds />
      <RunShellSettings bang />
      <AllowRules />
      <FilesChanged />
      <Section name="Agents on this Mac"><AutomationGuardRow /></Section>
      <AdvancedFold count={1 + (allowRules > 0 ? 1 : 0)}>
        <Section name={MODE_MENU.advancedSection} heading={false}>
          <SwitchRow k="moreModesInMenu" />
          <ClaudeAllowRulesRow />
        </Section>
      </AdvancedFold>
    </Sections>
  );
}

/** ticket 1406: the Claude allow-rules fact that used to sit at the foot of the mode menu. Nothing when there are none. */
function ClaudeAllowRulesRow() {
  const n = useClaudeDefaults((d) => d.defaults?.allowRuleCount ?? 0);
  if (n === 0) return null;
  return <SettingRow label={AGENT_FEATURES.copy.claudeAllowRules(n)} help={AGENT_FEATURES.copy.claudeAllowRulesHelp}>{null}</SettingRow>;
}

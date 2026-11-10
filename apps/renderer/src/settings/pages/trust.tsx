import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { QUIET_FILES } from '#config';
import { ApprovalRows } from '../ApprovalSettings';
import { BypassKinds } from '../BypassKinds';
import { FilesChanged } from '../OtherFiles';
import { AutomationGuardRow } from '../Permissions';
import { RunShellSettings } from '../RunShellSettings';
import { Section, Sections } from '../row';
import { AllowRules, TrustLevelRow } from '../TrustSettings';

/**
 * Trust (ticket 1165, L0): the old Trust page without the email rows (Notifications) and Mac permissions (Diagnostics), plus Shell commands (it was on Chats) and the
 * AppleScript switch. Nothing here changes a default or a stored value; lane L2 groups Bypass by severity and converts the rows.
 */
export function Trust() {
  return (
    <Sections>
      <Section name="New chats start in"><TrustLevelRow /></Section>
      <Section name="When I’m away"><ApprovalRows /></Section>
      <Section name={BYPASS_HELD.copy.section} bare><BypassKinds /></Section>
      <Section name="Shell commands"><RunShellSettings bang /></Section>
      <Section name="Always allowed" bare><AllowRules /></Section>
      <Section name={QUIET_FILES.copy.section} bare><FilesChanged /></Section>
      <Section name="Agents on this Mac"><AutomationGuardRow /></Section>
    </Sections>
  );
}

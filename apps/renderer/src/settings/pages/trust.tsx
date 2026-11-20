import { ApprovalRows } from '../ApprovalSettings';
import { BypassKinds } from '../BypassKinds';
import { FilesChanged } from '../OtherFiles';
import { AutomationGuardRow } from '../Permissions';
import { RunShellSettings } from '../RunShellSettings';
import { Section, Sections } from '../row';
import { AllowRules, TrustLevelRow } from '../TrustSettings';

/**
 * Trust (ticket 1165): New chats start in · When I'm away · Bypass (11 kinds in three groups by severity) · Shell commands · Always allowed · Files changed ·
 * Agents on this Mac. Wave 4 changes how the rows are laid out and grouped, never what they do: no default, stored value or write changed. The email rows are on
 * Notifications and Mac permissions on Diagnostics.
 */
export function Trust() {
  return (
    <Sections>
      <Section name="New chats start in" heading={false}><TrustLevelRow /></Section>
      <ApprovalRows />
      <BypassKinds />
      <RunShellSettings bang />
      <AllowRules />
      <FilesChanged />
      <Section name="Agents on this Mac"><AutomationGuardRow /></Section>
    </Sections>
  );
}

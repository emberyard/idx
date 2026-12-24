import { AGENT_ACTIVITY, AGENT_FEATURES, MODE_MENU, PERMISSIONS } from '#config';
import { useClaudeDefaults } from '../../store/claudeDefaults';
import { AlwaysAskList, ApprovalRows } from '../ApprovalSettings';
import { BypassKinds } from '../BypassKinds';
import { FilesChanged } from '../OtherFiles';
import { AutomationGuardRow, PermissionsCenter } from '../Permissions';
import { RunShellSettings } from '../RunShellSettings';
import { useEffect, useState } from 'react';
import { AdvancedFold, ListToggleRow, Section, Sections, SettingRow, SwitchRow } from '../row';
import { useSettingReveal } from '../reveal';
import { AllowRules } from '../TrustSettings';

/**
 * Safety: what still asks me · if I don't answer · cautious ones when away · questions answered for me · run commands from chat. Behind More settings:
 * always allowed · files changed · Mac apps · Claude in Chrome · the two extra modes · Mac permissions. How a new chat starts is on Chats.
 */
const LISTS = {
  held: { label: 'What still asks me', help: 'What a chat that runs without asking still stops for: spending, secrets, publishing and the like.', keys: ['approvalBypassHeld', 'approvalBypassAllowed', 'approvalAlwaysAsk'] },
  shell: { label: 'Run commands from chat', help: 'The ! in the message box, and the Run and Paste buttons on a command in an answer.', keys: ['shellMode', 'runShellEnabled', 'runShellConfirmAll', 'runShellOff', 'runShellCustom'] },
} as const;
type ListId = keyof typeof LISTS;

export function Trust() {
  const [open, setOpen] = useState<ListId | null>(null);
  const target = useSettingReveal((s) => s.target?.key);
  useEffect(() => {
    if (target === undefined) return;
    const hit = (Object.keys(LISTS) as ListId[]).find((id) => (LISTS[id].keys as readonly string[]).includes(target));
    if (hit) setOpen(hit);
  }, [target]);
  const row = (id: ListId) => <ListToggleRow name={id} label={LISTS[id].label} help={LISTS[id].help} open={open === id} onToggle={() => setOpen(open === id ? null : id)} />;
  return (
    <Sections>
      <Section name="Approvals" heading={false}>
        {row('held')}
        <ApprovalRows />
        {row('shell')}
      </Section>
      {open === 'shell' ? <RunShellSettings bang /> : null}
      {open === 'held' ? <><BypassKinds /><AlwaysAskList /></> : null}
      <AdvancedFold sections={[PERMISSIONS.section]}>
        <AllowRules />
        <FilesChanged />
        <Section name="Agents on this Mac"><AutomationGuardRow /></Section>
        <Section name={AGENT_ACTIVITY.claudeChrome.label}><SwitchRow k="claudeChrome" more={AGENT_ACTIVITY.claudeChrome.description} /></Section>
        <Section name={MODE_MENU.advancedSection} heading={false}>
          <SwitchRow k="moreModesInMenu" />
          <ClaudeAllowRulesRow />
        </Section>
        <Section name={PERMISSIONS.section} bare><PermissionsCenter guard={false} /></Section>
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
